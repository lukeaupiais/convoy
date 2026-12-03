import { ArrowDownUp, ChevronLeft, ChevronRight, Filter, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  DataFilter,
  DataPage,
  DataSort,
  DataStructure,
  DataTableRef,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { DataGrid } from './DataGrid';

const PAGE = 50;
const OPS: DataFilter['op'][] = ['=', '!=', '<', '>', 'contains', 'is null', 'is not null'];

/** One table's tab: Filter, Sort and paging above the grid, and Data or Structure below it. */
export function TableView({
  table,
  readOnly,
  load,
  describe,
}: {
  table: DataTableRef;
  readOnly: boolean;
  load: (input: { filter?: DataFilter; sort?: DataSort; offset: number }) => Promise<DataPage>;
  describe: () => Promise<DataStructure>;
}) {
  const [view, setView] = useState<'Data' | 'Structure'>('Data');
  const [page, setPage] = useState<DataPage>();
  const [structure, setStructure] = useState<DataStructure>();
  const [sort, setSort] = useState<DataSort>();
  const [filter, setFilter] = useState<DataFilter>();
  const [draft, setDraft] = useState<DataFilter>();
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setError('');
    load({ filter, sort, offset })
      .then((next) => live && setPage(next))
      .catch((caught) => live && setError(errorMessage(caught)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, sort, offset, reload]);
  useEffect(() => {
    if (view !== 'Structure' || structure) return;
    describe()
      .then(setStructure)
      .catch((caught) => setError(errorMessage(caught)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const columns = page?.columns ?? [];
  const toggleSort = (column: string) => {
    setOffset(0);
    setSort((current) =>
      current?.column !== column
        ? { column, direction: 'asc' }
        : current.direction === 'asc'
          ? { column, direction: 'desc' }
          : undefined,
    );
  };
  const applyFilter = (next?: DataFilter) => {
    setOffset(0);
    setFilter(next);
    setDraft(undefined);
  };
  const total = page?.total ?? 0;
  return (
    <div className="data-table-view">
      {view === 'Data' && (
        <div className="data-bar">
          <button
            className="secondary"
            aria-pressed={!!filter || !!draft}
            onClick={() =>
              setDraft(draft ? undefined : (filter ?? { column: columns[0]?.name ?? '', op: '=' }))
            }
            disabled={!columns.length}
          >
            <Filter size={13} aria-hidden="true" />
            {filter
              ? `${filter.column} ${filter.op}${filter.op.startsWith('is ') ? '' : ` ${filter.value ?? ''}`}`
              : 'Filter'}
          </button>
          {sort && (
            <button className="secondary" onClick={() => setSort(undefined)}>
              <ArrowDownUp size={13} aria-hidden="true" />
              Sort: {sort.column}
              <X size={12} aria-label="Clear sort" />
            </button>
          )}
          <span className="data-bar-end">
            {page &&
              (total
                ? `${(offset + 1).toLocaleString()}–${Math.min(offset + PAGE, total).toLocaleString()} of ${total.toLocaleString()}`
                : 'No rows')}
            <button
              className="secondary"
              aria-label="Previous page"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE))}
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <button
              className="secondary"
              aria-label="Next page"
              disabled={offset + PAGE >= total}
              onClick={() => setOffset(offset + PAGE)}
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
            <button className="secondary" aria-label="Reload" onClick={() => setReload(reload + 1)}>
              <RefreshCw size={13} aria-hidden="true" />
            </button>
          </span>
        </div>
      )}
      {view === 'Data' && draft && (
        <form
          className="data-filter"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilter(draft);
          }}
        >
          <select
            aria-label="Column"
            value={draft.column}
            onChange={(event) => setDraft({ ...draft, column: event.target.value })}
          >
            {columns.map((column) => (
              <option key={column.name}>{column.name}</option>
            ))}
          </select>
          <select
            aria-label="Operator"
            value={draft.op}
            onChange={(event) => setDraft({ ...draft, op: event.target.value as DataFilter['op'] })}
          >
            {OPS.map((op) => (
              <option key={op}>{op}</option>
            ))}
          </select>
          {!draft.op.startsWith('is ') && (
            <input
              aria-label="Value"
              value={draft.value ?? ''}
              onChange={(event) => setDraft({ ...draft, value: event.target.value })}
              autoFocus
            />
          )}
          <button type="submit" className="primary">
            Apply
          </button>
          {filter && (
            <button type="button" className="secondary" onClick={() => applyFilter(undefined)}>
              Clear
            </button>
          )}
        </form>
      )}
      {error && (
        <p className="data-error" role="alert">
          {error}
        </p>
      )}
      {view === 'Data' ? (
        page && (
          <DataGrid
            columns={page.columns}
            rows={page.rows}
            offset={offset}
            sorted={sort}
            sort={toggleSort}
          />
        )
      ) : structure ? (
        <div className="data-structure">
          <DataGrid
            columns={[
              { name: 'column', type: '' },
              { name: 'type', type: '' },
              { name: 'nullable', type: '' },
              { name: 'default', type: '' },
            ]}
            rows={structure.columns.map((c) => [
              c.name,
              c.type,
              c.nullable ? 'YES' : 'NO',
              c.default,
            ])}
          />
          {[
            ['Indexes', structure.indexes],
            ['Foreign keys', structure.foreignKeys],
          ].map(([title, list]) =>
            (list as DataStructure['indexes']).length ? (
              <section key={title as string}>
                <h3>{title as string}</h3>
                <DataGrid
                  columns={[
                    { name: 'name', type: '' },
                    { name: 'definition', type: '' },
                  ]}
                  rows={(list as DataStructure['indexes']).map((i) => [i.name, i.definition])}
                />
              </section>
            ) : null,
          )}
        </div>
      ) : (
        <p className="data-note">Loading structure…</p>
      )}
      <footer className="data-foot">
        <div className="data-switch" role="tablist" aria-label={`${table.name} view`}>
          {(['Data', 'Structure'] as const).map((name) => (
            <button
              key={name}
              role="tab"
              aria-selected={view === name}
              onClick={() => setView(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {readOnly && <span>Read only</span>}
      </footer>
    </div>
  );
}
