import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';
import { oneStatement } from '../../packages/runner/src/data-sql.mjs';
import { parseEnv } from '../../packages/runner/src/data-access.mjs';

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** A repository whose git-ignored files (env, SQLite) live only in the main checkout. */
async function workspace(env = '') {
  const repository = await mkdtemp(join(tmpdir(), 'convoy-data-'));
  git(repository, 'init', '-q', '-b', 'main');
  git(repository, 'config', 'user.name', 'Data Person');
  git(repository, 'config', 'user.email', 'data@example.com');
  await writeFile(join(repository, '.gitignore'), '.env\ndata/\n');
  git(repository, 'add', '.');
  git(repository, 'commit', '-qm', 'Start');
  await writeFile(join(repository, '.env'), env);
  await mkdir(join(repository, 'data'));
  const db = new DatabaseSync(join(repository, 'data', 'app.sqlite'));
  db.exec(`create table users (id integer primary key, email text not null, team_id int references teams(id));
    create table teams (id integer primary key, name text);
    create index users_email on users(email);
    create view people as select email from users;
    insert into teams values (1, 'Core');
    insert into users (email, team_id) values ('ada@example.com', 1), ('grace@example.com', 1), ('linus@example.com', null);`);
  db.close();
  const { path } = await executeRunner({
    action: 'provision',
    repository,
    workspaceId: 'code-data1234',
  });
  const data = (request) => executeRunner({ action: 'data', workspace: path, request });
  return { data };
}

test('Data finds the databases a repository points at, without showing passwords', async () => {
  const { data } = await workspace(
    '# local\nDATABASE_URL="postgres://app:s3cret@localhost:5432/app_dev"\nREDIS_URL=redis://x\n',
  );
  const { databases } = await data({ op: 'find' });
  assert.deepEqual(databases, [
    {
      source: 'env',
      file: '.env',
      key: 'DATABASE_URL',
      label: 'app_dev',
      display: 'postgres://app@localhost:5432/app_dev',
    },
    { source: 'sqlite', path: 'data/app.sqlite', label: 'app.sqlite' },
  ]);
});

test('Data lists, pages, filters and describes SQLite tables, read only by default', async () => {
  const { data } = await workspace();
  const database = { source: 'sqlite', path: 'data/app.sqlite' };
  const { tables } = await data({ op: 'tables', database });
  assert.deepEqual(
    tables.map((t) => [t.name, t.kind, t.rows]),
    [
      ['people', 'view', null],
      ['teams', 'table', 1],
      ['users', 'table', 3],
    ],
  );
  const users = { schema: 'main', name: 'users' };
  const page = await data({
    op: 'table',
    database,
    table: users,
    sort: { column: 'email', direction: 'desc' },
  });
  assert.deepEqual(
    page.columns.map((c) => c.name),
    ['id', 'email', 'team_id'],
  );
  assert.equal(page.total, 3);
  assert.deepEqual(page.rows[0], [3, 'linus@example.com', null]);
  const filtered = await data({
    op: 'table',
    database,
    table: users,
    filter: { column: 'email', op: 'contains', value: 'GRACE' },
  });
  assert.deepEqual([filtered.total, filtered.rows[0][1]], [1, 'grace@example.com']);
  await assert.rejects(
    data({ op: 'table', database, table: users, filter: { column: 'x; drop', op: '=', value: 1 } }),
    /table’s columns/,
  );
  const structure = await data({ op: 'structure', database, table: users });
  assert.deepEqual(
    structure.indexes.map((i) => i.name),
    ['users_email'],
  );
  assert.match(structure.foreignKeys[0].definition, /REFERENCES teams\(id\)/);
  const result = await data({
    op: 'query',
    database,
    sql: 'select email from users where team_id = 1 order by id;',
  });
  assert.deepEqual(result.rows, [['ada@example.com'], ['grace@example.com']]);
  await assert.rejects(data({ op: 'query', database, sql: 'delete from users' }), /read only/);
  await assert.rejects(
    data({ op: 'query', database, sql: 'select 1; delete from users' }),
    /one statement/,
  );
  const write = await data({
    op: 'query',
    database: { ...database, readOnly: false },
    sql: 'delete from users where id = 3',
  });
  assert.equal(write.changed, 1);
  await assert.rejects(
    data({ op: 'tables', database: { source: 'sqlite', path: '../outside.sqlite' } }),
    /repository/,
  );
});

test(
  'Data runs Postgres queries in a read-only transaction',
  { skip: !process.env.CONVOY_TEST_DATABASE_URL },
  async () => {
    const { data } = await workspace(`DATABASE_URL=${process.env.CONVOY_TEST_DATABASE_URL}\n`);
    const database = { source: 'env', file: '.env', key: 'DATABASE_URL' };
    const writable = { ...database, readOnly: false };
    await data({ op: 'query', database: writable, sql: 'drop table if exists convoy_data_test' });
    await data({
      op: 'query',
      database: writable,
      sql: 'create table convoy_data_test (id serial primary key, email text, seen timestamptz)',
    });
    await data({
      op: 'query',
      database: writable,
      sql: "insert into convoy_data_test (email, seen) values ('ada@example.com', '2026-12-03T10:00:00Z'), ('grace@example.com', null)",
    });
    const { tables } = await data({ op: 'tables', database });
    assert.ok(tables.some((t) => t.name === 'convoy_data_test' && t.schema === 'public'));
    const table = { schema: 'public', name: 'convoy_data_test' };
    const page = await data({
      op: 'table',
      database,
      table,
      filter: { column: 'seen', op: 'is null' },
    });
    assert.deepEqual([page.total, page.rows[0][1]], [1, 'grace@example.com']);
    assert.equal(page.columns[2].type, 'timestamp with time zone');
    const structure = await data({ op: 'structure', database, table });
    assert.match(structure.indexes[0].definition, /UNIQUE INDEX .*\(id\)/);
    const result = await data({
      op: 'query',
      database,
      sql: 'select id, email from convoy_data_test order by id',
    });
    assert.deepEqual(result.columns, [
      { name: 'id', type: 'integer' },
      { name: 'email', type: 'text' },
    ]);
    assert.deepEqual(result.rows[0], ['1', 'ada@example.com']);
    await assert.rejects(
      data({ op: 'query', database, sql: 'delete from convoy_data_test' }),
      /read only/,
    );
    await assert.rejects(
      data({ op: 'query', database, sql: 'select 1; select 2' }),
      /one statement/,
    );
    await data({ op: 'query', database: writable, sql: 'drop table convoy_data_test' });
  },
);

test('Data reads env files and statements the way people write them', () => {
  const env = parseEnv('export A="x y" # c\nB=\'q\'\nC=plain # note\n#D=no\n');
  assert.deepEqual(
    [...env],
    [
      ['A', 'x y'],
      ['B', 'q'],
      ['C', 'plain'],
    ],
  );
  assert.equal(oneStatement("select ';' -- ; drop\n;  "), true);
  assert.equal(oneStatement('select 1; select 2'), false);
  assert.equal(oneStatement("select 'it''s'; /* x */"), true);
});
