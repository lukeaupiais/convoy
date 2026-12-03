import { Eye, FileCode2, Search, Table2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { DataTableRef, DataTableSummary, SavedDataQuery } from '../../shared/api/runtime';

export const tableKey = (table: DataTableRef) => `${table.schema}.${table.name}`;

/** Tables and views, like TablePlus's sidebar: a search box, then each kind with row counts. */
export function TableList({
  tables,
  active,
  open,
  queries = [],
  openQuery,
  deleteQuery,
}: {
  tables?: DataTableSummary[];
  active?: string;
  open: (table: DataTableSummary) => void;
  queries?: SavedDataQuery[];
  openQuery: (query: SavedDataQuery) => void;
  deleteQuery: (query: SavedDataQuery) => void;
}) {
  const [search, setSearch] = useState('');
  const shown = (tables ?? []).filter((table) =>
    table.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  // Only schemas other than the default are named, as `schema.table`.
  const schemas = new Set(shown.map((table) => table.schema));
  const name = (table: DataTableSummary) =>
    schemas.size > 1 && !['public', 'main'].includes(table.schema)
      ? `${table.schema}.${table.name}`
      : table.name;
  const section = (kind: 'table' | 'view', title: string) => {
    const list = shown.filter((table) => table.kind === kind);
    if (!list.length) return null;
    const Icon = kind === 'table' ? Table2 : Eye;
    return (
      <section>
        <h2>{title}</h2>
        <ul>
          {list.map((table) => (
            <li key={tableKey(table)} aria-selected={active === tableKey(table)}>
              <button onClick={() => open(table)}>
                <Icon size={13} aria-hidden="true" />
                <span>{name(table)}</span>
                {table.rows !== null && <small>{table.rows.toLocaleString()}</small>}
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  return (
    <nav className="data-tables" aria-label="Tables">
      <label className="data-search">
        <Search size={13} aria-hidden="true" />
        <input
          type="search"
          placeholder="Search tables"
          aria-label="Search tables"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {!tables ? (
        <p className="data-note">Loading tables…</p>
      ) : (
        <>
          {section('table', 'Tables')}
          {section('view', 'Views')}
          {queries.length > 0 && (
            <section>
              <h2>Queries</h2>
              <ul>
                {queries.map((query) => (
                  <li key={query.id} aria-selected={active === `saved-${query.id}`}>
                    <button onClick={() => openQuery(query)}>
                      <FileCode2 size={13} aria-hidden="true" />
                      <span>{query.name}.sql</span>
                    </button>
                    <button
                      className="data-query-delete"
                      aria-label={`Delete ${query.name}.sql`}
                      title="Delete query"
                      onClick={() => deleteQuery(query)}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!shown.length && (
            <p className="data-note">{tables.length ? 'No tables match.' : 'No tables yet.'}</p>
          )}
        </>
      )}
    </nav>
  );
}
