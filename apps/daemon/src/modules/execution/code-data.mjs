import { randomUUID } from 'node:crypto';
import { requiredText } from '../../shared/validation.mjs';

/** The Data view's reads and queries, run on the project's runner through a person's code workspace. */
export const codeDataCommands = [
  'findDatabases',
  'dataTables',
  'dataTable',
  'dataStructure',
  'runQuery',
];

const OPS = {
  findDatabases: 'find',
  dataTables: 'tables',
  dataTable: 'table',
  dataStructure: 'structure',
  runQuery: 'query',
};
const MAX_SQL_CHARS = 100_000;
const FILTER_OPS = ['=', '!=', '<', '>', '<=', '>=', 'contains', 'is null', 'is not null'];

/** Where a project's database is: an env-file key or a SQLite file in the repository, never a password. */
export function projectDatabase(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object') throw new Error('Choose a database.');
  const shown = {
    label: requiredText(value.label, 'Database name', 200),
    ...(value.display ? { display: requiredText(value.display, 'Database address', 1000) } : {}),
    readOnly: value.readOnly !== false,
  };
  if (value.source === 'env') {
    if (!/^\.env[\w.-]*$/.test(value.file ?? ''))
      throw new Error('Choose an env file in the repository.');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.key ?? ''))
      throw new Error('Choose a variable in the env file.');
    return { source: 'env', file: value.file, key: value.key, ...shown };
  }
  if (value.source === 'sqlite') {
    const path = requiredText(value.path, 'SQLite file', 1000);
    if (path.startsWith('/') || path.split('/').includes('..'))
      throw new Error('Choose a file in the repository.');
    return { source: 'sqlite', path, ...shown };
  }
  if (value.source === 'secret') {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.name ?? ''))
      throw new Error('Choose a project secret.');
    return { source: 'secret', name: value.name, ...shown };
  }
  throw new Error('Data connects to Postgres URLs and SQLite files.');
}

function table(value) {
  if (!value || typeof value !== 'object') throw new Error('Choose a table.');
  return {
    schema: requiredText(value.schema, 'Schema', 200),
    name: requiredText(value.name, 'Table', 200),
  };
}

function filter(value) {
  if (value === undefined || value === null) return undefined;
  if (!FILTER_OPS.includes(value.op)) throw new Error('Choose how to filter.');
  return {
    column: requiredText(value.column, 'Column', 200),
    op: value.op,
    value: String(value.value ?? ''),
  };
}

function sort(value) {
  if (value === undefined || value === null) return undefined;
  return {
    column: requiredText(value.column, 'Column', 200),
    direction: value.direction === 'desc' ? 'desc' : 'asc',
  };
}

export function createCodeData({ asPerson, project, secret }) {
  return {
    handles: (action) => codeDataCommands.includes(action),
    /** Queries are the person's own, like commit: only their own workspace can run them. */
    async command(session, input) {
      if (session.kind !== 'code') throw new Error('Open Data from your own workspace.');
      if (!session.workspace) throw new Error('This workspace isn’t ready yet. Open Data again.');
      const op = OPS[input.action];
      const request = { op };
      if (op !== 'find') {
        const database = project(session.projectId)?.database;
        if (!database) throw new Error('Connect a database first.');
        request.database = database;
        // A pasted URL is a project secret; it goes to the runner only for this request.
        if (database.source === 'secret') {
          const url = secret(session, database.name);
          if (!url)
            throw new Error(
              `The project secret ${database.name} is gone. Connect the database again.`,
            );
          request.database = { ...database, url };
        }
      }
      if (op === 'table' || op === 'structure') request.table = table(input.table);
      if (op === 'table') {
        request.filter = filter(input.filter);
        request.sort = sort(input.sort);
        request.offset = Math.max(0, Math.floor(Number(input.offset) || 0));
      }
      if (op === 'query') {
        if (typeof input.sql !== 'string' || !input.sql.trim())
          throw new Error('Write a query first.');
        if (input.sql.length > MAX_SQL_CHARS)
          throw new Error('Queries can be up to 100,000 characters.');
        request.sql = input.sql;
      }
      return asPerson(session, { action: 'data', request });
    },
  };
}

const MAX_SAVED_QUERIES = 200;

/**
 * Saved queries are shared with everyone on the project, like a team's query folder in
 * TablePlus. They aren't project settings, so saving one doesn't change the project's revision.
 */
export function dataQueryCommand(project, command) {
  project.queries ??= [];
  if (command.action === 'deleteDataQuery') {
    project.queries = project.queries.filter((query) => query.id !== command.id);
    return { queries: project.queries };
  }
  const name = requiredText(command.name, 'Query name', 200).replace(/\.sql$/i, '');
  if (typeof command.sql !== 'string' || command.sql.length > MAX_SQL_CHARS)
    throw new Error('Queries can be up to 100,000 characters.');
  // Saving under a name that's taken replaces that query, as saving over a file does.
  const existing =
    project.queries.find((query) => command.id && query.id === command.id) ??
    project.queries.find((query) => query.name === name);
  if (existing) {
    project.queries = project.queries.filter((query) => query === existing || query.name !== name);
    Object.assign(existing, { name, sql: command.sql });
  } else {
    if (project.queries.length >= MAX_SAVED_QUERIES)
      throw new Error(`A project can keep up to ${MAX_SAVED_QUERIES} queries.`);
    project.queries.push({ id: randomUUID(), name, sql: command.sql });
  }
  project.queries.sort((a, b) => a.name.localeCompare(b.name));
  return { queries: project.queries };
}
