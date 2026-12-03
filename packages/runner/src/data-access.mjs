/**
 * The project's database, as the Data view shows it: find it in the repository, list its
 * tables, page through rows and run SQL.
 *
 * Like commit and push, this is the person's own action, so it runs on the runner itself
 * rather than in the sandbox, and a database on the runner's localhost works. Postgres goes
 * through `pg`; SQLite through `node:sqlite` in a worker thread (see data-sqlite.mjs), so a
 * slow query can be stopped without blocking the runner. Read only is enforced by the
 * database: a READ ONLY transaction, or a file opened read-only.
 */
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import pg from 'pg';
import Cursor from 'pg-cursor';
import { sqliteFiles, sqliteRequest, sqliteTarget } from './data-sqlite.mjs';
import { cell, filterClause, ident, orderClause, PAGE_ROWS, MAX_QUERY_ROWS } from './data-sql.mjs';

const QUERY_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 10_000;
const ENV_FILES = ['.env', '.env.local', '.env.development', '.env.development.local'];
const POSTGRES_URL = /^postgres(ql)?:\/\//i;

/**
 * The main checkout: env files and local databases are usually git-ignored, so worktrees lack them.
 * It is the folder that holds the shared Git directory as its `.git`; when none does (a
 * `--separate-git-dir` clone), the folder itself is the checkout.
 */
export async function mainCheckout(git, root, signal) {
  const result = await git(
    root,
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    signal,
  );
  if (result.code !== 0) return root;
  const common = result.output.trim();
  try {
    if ((await realpath(join(dirname(common), '.git'))) === (await realpath(common))) return dirname(common);
  } catch {}
  return root;
}

/** KEY=value lines, as dotenv reads them (export prefix, quotes and comments). */
export function parseEnv(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.indexOf(quote, 1) > 0)
      value = value.slice(1, value.indexOf(quote, 1));
    else value = value.replace(/\s+#.*$/, '');
    values.set(match[1], value);
  }
  return values;
}

/** A URL to show: the password is never shown, and never leaves the runner. */
function displayUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.password = '';
    return parsed.toString();
  } catch {
    return 'postgres://…';
  }
}

/** The databases the repository points at: Postgres URLs in env files, and SQLite files. */
export async function findDatabases(base) {
  const found = [];
  for (const file of ENV_FILES) {
    const text = await readFile(join(base, file), 'utf8').catch(() => null);
    if (text === null) continue;
    for (const [key, value] of parseEnv(text))
      if (POSTGRES_URL.test(value)) {
        const name = (() => {
          try {
            return decodeURIComponent(new URL(value).pathname.slice(1)) || key;
          } catch {
            return key;
          }
        })();
        found.push({ source: 'env', file, key, label: name, display: displayUrl(value) });
      }
  }
  return [...found, ...(await sqliteFiles(base))];
}

/** Where to connect, from the project's database setting. */
async function target(base, database) {
  if (database?.source === 'sqlite')
    return { kind: 'sqlite', path: await sqliteTarget(base, database.path) };
  let url;
  if (database?.source === 'env') {
    if (!/^\.env[\w.-]*$/.test(database.file ?? ''))
      throw new Error('Choose an env file in the repository.');
    const text = await readFile(join(base, database.file), 'utf8').catch(() => {
      throw new Error(`${database.file} isn’t in the repository any more.`);
    });
    url = parseEnv(text).get(database.key);
    if (!url) throw new Error(`${database.key} isn’t in ${database.file} any more.`);
  } else if (database?.source === 'secret') url = database.url;
  if (!url || !POSTGRES_URL.test(url))
    throw new Error('Data connects to Postgres URLs and SQLite files.');
  return { kind: 'postgres', url };
}

// The database's own words for the failures people can fix, said the way Data says them.
function failure(error, url) {
  const message = String(error?.message ?? error);
  if (error?.code === '25006' || /readonly database|read-only transaction/i.test(message))
    return new Error('This connection is read only. Turn off Read only to change data.');
  if (error?.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(message)) {
    const host = url ? new URL(url).host : 'the database';
    return new Error(`Couldn’t reach ${host}. Is the database running on the runner’s computer?`);
  }
  if (error?.code === '28P01' || error?.code === '28000')
    return new Error('The database refused the user name or password.');
  if (/multiple commands into a prepared statement/.test(message))
    return new Error('Run one statement at a time.');
  return error instanceof Error ? error : new Error(message);
}

async function postgres(url, readOnly, run) {
  // Every value comes back as Postgres prints it, so the grid shows exactly what is stored.
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    application_name: 'Convoy Data',
    types: { getTypeParser: () => (value) => value },
  });
  try {
    await client.connect();
    await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    await client.query(`SET LOCAL statement_timeout = ${QUERY_TIMEOUT_MS}`);
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    throw failure(error, url);
  } finally {
    await client.end().catch(() => {});
  }
}

const relation = (table) => `${ident(table.schema)}.${ident(table.name)}`;

async function postgresColumns(client, table) {
  const result = await client.query(
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
            not a.attnotnull as nullable, pg_get_expr(d.adbin, d.adrelid) as "default"
       from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`,
    [relation(table)],
  );
  return result.rows.map((row) => ({ ...row, nullable: row.nullable === 't' }));
}

const postgresOps = {
  async tables(client) {
    const result = await client.query(
      `select n.nspname as schema, c.relname as name,
              case when c.relkind in ('v', 'm') then 'view' else 'table' end as kind,
              case when c.reltuples >= 0 then c.reltuples::bigint else s.n_live_tup end as rows
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         left join pg_stat_user_tables s on s.relid = c.oid
        where c.relkind in ('r', 'p', 'v', 'm') and not c.relispartition
          and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
        order by 1, 2`,
    );
    return {
      tables: result.rows.map((row) => ({
        ...row,
        rows: row.rows === null ? null : Number(row.rows),
      })),
    };
  },
  async table(client, request) {
    const columns = await postgresColumns(client, request.table);
    const names = columns.map((column) => column.name);
    const where = filterClause(
      request.filter,
      names,
      () => '$1',
      'ILIKE',
      (column) => `${column}::text`,
    );
    const params = where.params;
    const offset = Math.max(0, Math.floor(Number(request.offset) || 0));
    const rows = await client.query({
      text: `select * from ${relation(request.table)}${where.sql}${orderClause(request.sort, names)} limit ${PAGE_ROWS} offset ${offset}`,
      values: params,
      rowMode: 'array',
    });
    const count = await client.query(
      `select count(*) from ${relation(request.table)}${where.sql}`,
      params,
    );
    return {
      columns: columns.map(({ name, type }) => ({ name, type })),
      rows: rows.rows.map((row) => row.map(cell)),
      total: Number(count.rows[0].count),
      offset,
    };
  },
  async structure(client, request) {
    const columns = await postgresColumns(client, request.table);
    const indexes = await client.query(
      `select c.relname as name, pg_get_indexdef(i.indexrelid) as definition
         from pg_index i join pg_class c on c.oid = i.indexrelid where i.indrelid = $1::regclass order by 1`,
      [relation(request.table)],
    );
    const foreignKeys = await client.query(
      `select conname as name, pg_get_constraintdef(oid) as definition
         from pg_constraint where conrelid = $1::regclass and contype = 'f' order by 1`,
      [relation(request.table)],
    );
    return { columns, indexes: indexes.rows, foreignKeys: foreignKeys.rows };
  },
  async query(client, request) {
    const started = performance.now();
    const cursor = client.query(new Cursor(request.sql, [], { rowMode: 'array' }));
    const rows = await cursor.read(MAX_QUERY_ROWS + 1);
    const result = cursor._result;
    await cursor.close();
    const ms = Math.round(performance.now() - started);
    const fields = result.fields ?? [];
    const types = fields.length
      ? new Map(
          (
            await client.query(
              'select oid::int as oid, format_type(oid, null) as type from pg_type where oid = any($1)',
              [fields.map((field) => field.dataTypeID)],
            )
          ).rows.map((row) => [Number(row.oid), row.type]),
        )
      : new Map();
    return {
      columns: fields.map((field) => ({
        name: field.name,
        type: types.get(field.dataTypeID) ?? '',
      })),
      rows: rows.slice(0, MAX_QUERY_ROWS).map((row) => row.map(cell)),
      truncated: rows.length > MAX_QUERY_ROWS,
      changed: fields.length ? null : (result.rowCount ?? null),
      command: result.command ?? null,
      ms,
    };
  },
};

const OPS = ['tables', 'table', 'structure', 'query'];

/** One Data request: `find`, or an op on the project's database. */
export async function dataRequest(base, request) {
  if (request?.op === 'find') return { databases: await findDatabases(base) };
  if (!OPS.includes(request?.op)) throw new Error('Unknown Data request.');
  if (request.op === 'query' && !(typeof request.sql === 'string' && request.sql.trim()))
    throw new Error('Write a query first.');
  if (
    ['table', 'structure'].includes(request.op) &&
    !(request.table?.name && request.table?.schema)
  )
    throw new Error('Choose a table.');
  const readOnly = request.database?.readOnly !== false;
  const where = await target(base, request.database);
  if (where.kind === 'sqlite')
    return sqliteRequest({ ...request, readOnly }, where.path, QUERY_TIMEOUT_MS).catch((error) => {
      throw failure(error);
    });
  return postgres(where.url, readOnly, (client) => postgresOps[request.op](client, request));
}
