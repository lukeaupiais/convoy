# Data view spec

Status: Proposed.

## Purpose

Developers should be able to look at and query a project's database without
leaving Convoy. The reference is TablePlus and Supabase's table editor: tables on
the left, rows in a grid, a SQL tab with results below it.

## Decision

- **Data is a project view.** It sits under Code in the sidebar and appears for
  the same projects: those whose runner holds the repository.
- **One database per project.** The project stores where its database is, never a
  password:
  - `{ source: 'env', file, key }`: a URL in an env file of the repository, such
    as `DATABASE_URL` in `.env`. The runner reads it each time, so the URL never
    leaves the runner's computer.
  - `{ source: 'sqlite', path }`: a SQLite file in the repository.
  - `{ source: 'secret', name }`: a pasted URL, kept as an encrypted project
    secret (see the secrets store) and sent to the runner only for the query.
  - `readOnly` is on by default.
- **Queries run on the project's runner**, as the person, through their Code
  workspace session, like commit and push do. So a database on the runner's
  localhost works, and the lease, owner check and audit of that session apply.
  Env files are read from the main checkout, because they are usually
  git-ignored and absent from worktrees.
- **Embed proven tools.** Postgres goes through `pg`, SQLite through
  `node:sqlite`, and the SQL editor is the CodeMirror Code already uses.
- **Read only means the database enforces it.** Postgres runs each query in a
  `READ ONLY` transaction; SQLite opens the file read-only.

## Layout

The approved mockup is the reference (`convoy-data/1-browse.png`,
`2-query.png`, `3-connect.png`): the connection in the top bar, a table list
with row counts, Views and saved Queries; tabs for tables and queries; a grid
with column types, Filter, Sort and paging, and a Data / Structure switch; a SQL
tab with Run (⌘↵) and a results grid. The first visit opens Connect, which lists
the databases found in the repository and takes a pasted URL.

## Commands

- `findDatabases { sessionId }`: env-file URLs (`*_URL` keys whose value is a
  `postgres://` or `postgresql://` URL, shown without the password) and SQLite
  files in the repository.
- `setProjectDatabase { projectId, database }` (needs `project.manage`), with
  `database: null` to disconnect.
- `dataTables { sessionId }`: tables and views with estimated row counts.
- `dataTable { sessionId, table, filter?, sort?, offset }`: 50 rows with column
  names and types. A filter is one column, an operator and a value, sent as a
  query parameter.
- `dataStructure { sessionId, table }`: columns, indexes and foreign keys.
- `runQuery { sessionId, sql }`: columns, up to 1,000 rows, the row count and
  time taken. One statement at a time.
- Saved queries are kept with the project: `saveQuery { projectId, name, sql }`
  and `deleteQuery`.

## Out of scope

Editing cells in the grid, MySQL, more than one database per project, schema
changes from the UI and query history. Each can be added later behind the same
view.
