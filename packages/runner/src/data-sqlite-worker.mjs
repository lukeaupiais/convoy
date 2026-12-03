/** One Data request on a SQLite file, in its own thread. Read only opens the file read-only. */
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import {
  cell,
  filterClause,
  ident,
  MAX_QUERY_ROWS,
  oneStatement,
  orderClause,
  PAGE_ROWS,
} from './data-sql.mjs';

function columns(db, table) {
  return db
    .prepare(`pragma table_info(${ident(table.name)})`)
    .all()
    .map((row) => ({
      name: row.name,
      type: row.type,
      nullable: !row.notnull && !row.pk,
      default: row.dflt_value,
    }));
}

const ops = {
  tables(db) {
    const rows = db
      .prepare(
        `select name, type from sqlite_schema where type in ('table', 'view') and name not like 'sqlite_%' order by name`,
      )
      .all();
    return {
      tables: rows.map((row) => ({
        schema: 'main',
        name: row.name,
        kind: row.type,
        rows:
          row.type === 'table'
            ? Number(db.prepare(`select count(*) as n from ${ident(row.name)}`).get().n)
            : null,
      })),
    };
  },
  table(db, request) {
    const list = columns(db, request.table);
    const names = list.map((column) => column.name);
    const where = filterClause(
      request.filter,
      names,
      () => '?',
      'LIKE',
      (column) => `cast(${column} as text)`,
    );
    const offset = Math.max(0, Math.floor(Number(request.offset) || 0));
    const statement = db.prepare(
      `select * from ${ident(request.table.name)}${where.sql}${orderClause(request.sort, names)} limit ${PAGE_ROWS} offset ${offset}`,
    );
    statement.setReturnArrays(true);
    const rows = statement.all(...where.params);
    const total = db
      .prepare(`select count(*) as n from ${ident(request.table.name)}${where.sql}`)
      .get(...where.params).n;
    return {
      columns: list.map(({ name, type }) => ({ name, type })),
      rows: rows.map((row) => row.map(cell)),
      total: Number(total),
      offset,
    };
  },
  structure(db, request) {
    const indexes = db
      .prepare(
        `select name, coalesce(sql, 'automatic') as definition from sqlite_schema where type = 'index' and tbl_name = ? order by name`,
      )
      .all(request.table.name);
    const foreignKeys = db
      .prepare(`pragma foreign_key_list(${ident(request.table.name)})`)
      .all()
      .map((key) => ({
        name: `${key.from} → ${key.table}.${key.to}`,
        definition: `FOREIGN KEY (${key.from}) REFERENCES ${key.table}(${key.to})`,
      }));
    return {
      columns: columns(db, request.table),
      indexes: indexes.map((row) => ({ ...row })),
      foreignKeys,
    };
  },
  query(db, request) {
    if (!oneStatement(request.sql)) throw new Error('Run one statement at a time.');
    const started = performance.now();
    const statement = db.prepare(request.sql);
    const fields = statement.columns();
    if (!fields.length) {
      const result = statement.run();
      return {
        columns: [],
        rows: [],
        truncated: false,
        changed: Number(result.changes),
        command: null,
        ms: Math.round(performance.now() - started),
      };
    }
    statement.setReturnArrays(true);
    const rows = [];
    for (const row of statement.iterate()) {
      rows.push(row.map(cell));
      if (rows.length > MAX_QUERY_ROWS) break;
    }
    return {
      columns: fields.map((field) => ({ name: field.name, type: field.type ?? '' })),
      rows: rows.slice(0, MAX_QUERY_ROWS),
      truncated: rows.length > MAX_QUERY_ROWS,
      changed: null,
      command: null,
      ms: Math.round(performance.now() - started),
    };
  },
};

try {
  const db = new DatabaseSync(workerData.path, { readOnly: workerData.readOnly });
  try {
    parentPort.postMessage({ result: ops[workerData.op](db, workerData) });
  } finally {
    db.close();
  }
} catch (error) {
  parentPort.postMessage({ error: { message: error.message, code: error.code } });
}
