import { ChevronDown, Plug, Plus, Unplug, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  command,
  type DataTableSummary,
  type Project,
  type ProjectDatabase,
  type ProjectSecret,
  type SavedDataQuery,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Menu } from '../../shared/ui/Menu';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { ConnectDialog } from './ConnectDialog';
import { TableList, tableKey } from './TableList';
import { TableView } from './TableView';
import { QueryView } from './QueryView';
import { newDataQueryEvent } from './events';
import './data.css';

const ref = (table: DataTableSummary) => ({ schema: table.schema, name: table.name });

/** An open tab: a table, or a SQL query that keeps its text while other tabs are open. */
type Tab =
  | { key: string; uid: string; kind: 'table'; table: DataTableSummary }
  | { key: string; uid: string; kind: 'query'; name: string; sql: string; savedId?: string };

/** The project's database as TablePlus shows it: tables on the left, each opened as a tab. */
export function DataPage({
  project,
  secrets,
  runtimeAvailable,
}: {
  project: Project;
  /** The project's secrets, without values. */
  secrets: ProjectSecret[];
  runtimeAvailable: boolean;
}) {
  const database = project.database;
  const [sessionId, setSessionId] = useState<string>();
  const [connecting, setConnecting] = useState(false);
  const [tables, setTables] = useState<DataTableSummary[]>();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string>();
  const [error, setError] = useState('');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('data-context-slot')), []);

  // Queries run through the person's own code workspace, as commit and push do.
  async function open() {
    const opened = (await command('openCode', { projectId: project.id })).result;
    setSessionId(opened.sessionId);
    return opened.sessionId;
  }
  async function withControl<T>(run: (id: string) => Promise<T>) {
    try {
      return await run(sessionId ?? (await open()));
    } catch (caught) {
      if (!/Claim session control/.test(errorMessage(caught))) throw caught;
      return run(await open());
    }
  }
  const databaseKey = database ? JSON.stringify(database) : '';
  useEffect(() => {
    if (!runtimeAvailable || !database) return;
    let live = true;
    setError('');
    setTables(undefined);
    setTabs([]);
    setActive(undefined);
    withControl((id) => command('dataTables', { sessionId: id }))
      .then((done) => live && setTables(done.result.tables))
      .catch((caught) => {
        if (!live) return;
        setTables([]);
        setError(errorMessage(caught));
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, databaseKey, runtimeAvailable]);
  // Keep control while the page is open, as Code does.
  useEffect(() => {
    if (!sessionId) return;
    const timer = setInterval(
      () => void command('heartbeat', { sessionId }).catch(() => {}),
      30_000,
    );
    return () => clearInterval(timer);
  }, [sessionId]);

  async function connect(next: ProjectDatabase | { url: string; readOnly: boolean } | null) {
    if (next && 'url' in next) next = await keepUrl(next.url, next.readOnly);
    await command('setProjectDatabase', {
      projectId: project.id,
      revision: project.revision,
      database: next,
    });
    setConnecting(false);
  }
  // A pasted URL becomes the project secret DATABASE_URL; the project stores only its name.
  async function keepUrl(url: string, readOnly: boolean): Promise<ProjectDatabase> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('Paste a URL such as postgres://user:password@host:5432/database.');
    }
    if (!/^postgres(ql)?:$/.test(parsed.protocol))
      throw new Error('Data connects to Postgres URLs, starting postgres://.');
    const name = 'DATABASE_URL';
    const old = secrets.find((value) => value.name === name);
    await command(
      'saveProjectSecret',
      old
        ? { id: old.id, revision: old.revision, value: url }
        : { projectId: project.id, name, value: url },
    );
    parsed.password = '';
    return {
      source: 'secret',
      name,
      label: decodeURIComponent(parsed.pathname.slice(1)) || parsed.hostname,
      display: parsed.toString(),
      readOnly,
    };
  }
  const find = async () =>
    (await withControl((id) => command('findDatabases', { sessionId: id }))).result.databases;
  function openTable(table: DataTableSummary) {
    const key = tableKey(table);
    if (!tabs.some((tab) => tab.key === key))
      setTabs([...tabs, { key, uid: key, kind: 'table', table }]);
    setActive(key);
  }
  function newQuery() {
    let number = 1;
    while (tabs.some((tab) => tab.key === `query-${number}`)) number++;
    const key = `query-${number}`;
    setTabs((open) => [
      ...open,
      { key, uid: key, kind: 'query', name: `Query ${number}.sql`, sql: '' },
    ]);
    setActive(key);
  }
  const newQueryRef = useRef(newQuery);
  newQueryRef.current = newQuery;
  useEffect(() => {
    const listener = () => newQueryRef.current();
    window.addEventListener(newDataQueryEvent, listener);
    return () => window.removeEventListener(newDataQueryEvent, listener);
  }, []);
  function closeTab(key: string) {
    const index = tabs.findIndex((tab) => tab.key === key);
    const rest = tabs.filter((tab) => tab.key !== key);
    setTabs(rest);
    if (active === key) setActive(rest[Math.min(index, rest.length - 1)]?.key);
  }
  function openQuery(query: SavedDataQuery) {
    const key = `saved-${query.id}`;
    if (!tabs.some((tab) => tab.key === key))
      setTabs([
        ...tabs,
        {
          key,
          uid: key,
          kind: 'query',
          name: `${query.name}.sql`,
          sql: query.sql,
          savedId: query.id,
        },
      ]);
    setActive(key);
  }
  async function saveQuery(key: string, name: string, sql: string, savedId?: string) {
    const base = name.replace(/\.sql$/i, '');
    const { queries } = (
      await command('saveDataQuery', { projectId: project.id, id: savedId, name: base, sql })
    ).result;
    const id = savedId ?? queries.find((query) => query.name === base && query.sql === sql)?.id;
    const next = id ? `saved-${id}` : key;
    setTabs((open) =>
      open.map((tab) =>
        tab.key === key && tab.kind === 'query'
          ? { ...tab, key: next, name: `${base}.sql`, savedId: id }
          : tab,
      ),
    );
    setActive((current) => (current === key ? next : current));
  }
  async function deleteQuery(query: SavedDataQuery) {
    if (
      !(await confirmAction(`Delete ${query.name}.sql for everyone on the project?`, {
        confirmLabel: 'Delete',
      }))
    )
      return;
    await command('deleteDataQuery', { projectId: project.id, id: query.id }).catch((caught) =>
      setError(errorMessage(caught)),
    );
  }
  const editQuery = (key: string, sql: string) =>
    setTabs((open) =>
      open.map((tab) => (tab.key === key && tab.kind === 'query' ? { ...tab, sql } : tab)),
    );

  if (!runtimeAvailable && !database) return <p className="data-empty">Reconnect to open Data.</p>;
  return (
    <div className="data-page">
      {slot &&
        database &&
        createPortal(
          <Menu
            label="Database"
            className="data-connection"
            align="start"
            trigger={
              <>
                <span className="data-dot" aria-hidden="true" />
                <strong>{database.label}</strong>
                <code>
                  {database.display ??
                    (database.source === 'sqlite'
                      ? database.path
                      : database.source === 'secret'
                        ? database.name
                        : database.key)}
                  {database.readOnly ? ' · read only' : ''}
                </code>
                <ChevronDown size={14} aria-hidden="true" />
              </>
            }
          >
            <button onClick={() => setConnecting(true)}>
              <Plug size={14} aria-hidden="true" />
              Change database…
            </button>
            <button onClick={() => void connect(null).catch(() => {})}>
              <Unplug size={14} aria-hidden="true" />
              Disconnect
            </button>
          </Menu>,
          slot,
        )}
      {(!database || connecting) && (
        <ConnectDialog
          find={find}
          secrets={secrets.map((value) => value.name)}
          current={database}
          connect={connect}
          close={database ? () => setConnecting(false) : undefined}
        />
      )}
      <div className="data-work">
        <TableList
          tables={database ? tables : []}
          active={active}
          open={openTable}
          queries={database ? project.queries : []}
          openQuery={openQuery}
          deleteQuery={(query) => void deleteQuery(query)}
        />
        <section className="data-main" aria-label="Table">
          {database && (
            <div className="data-tabs" role="tablist">
              {tabs.map((tab) => (
                <div
                  key={tab.uid}
                  className="data-tab"
                  role="tab"
                  aria-selected={tab.key === active}
                >
                  <button onClick={() => setActive(tab.key)}>
                    {tab.kind === 'table' ? tab.table.name : tab.name}
                  </button>
                  <button
                    aria-label={`Close ${tab.kind === 'table' ? tab.table.name : tab.name}`}
                    onClick={() => closeTab(tab.key)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
              <button
                className="data-tab-new"
                aria-label="New query"
                title="New query"
                onClick={newQuery}
              >
                <Plus size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          {error && (
            <p className="data-error" role="alert">
              {error}
            </p>
          )}
          {database &&
            tabs.map((tab) => (
              <div key={tab.uid} className="data-tab-panel" hidden={tab.key !== active}>
                {tab.kind === 'table' ? (
                  <TableView
                    table={tab.table}
                    readOnly={database.readOnly}
                    load={async (input) =>
                      (
                        await withControl((id) =>
                          command('dataTable', { sessionId: id, table: ref(tab.table), ...input }),
                        )
                      ).result
                    }
                    describe={async () =>
                      (
                        await withControl((id) =>
                          command('dataStructure', { sessionId: id, table: ref(tab.table) }),
                        )
                      ).result
                    }
                  />
                ) : (
                  <QueryView
                    name={tab.name}
                    sql={tab.sql}
                    edit={(sql) => editQuery(tab.key, sql)}
                    saved={!!tab.savedId}
                    save={(name) => saveQuery(tab.key, name, tab.sql, tab.savedId)}
                    run={async (sql) =>
                      (await withControl((id) => command('runQuery', { sessionId: id, sql })))
                        .result
                    }
                  />
                )}
              </div>
            ))}
          {!active && !error && (
            <p className="data-empty">
              {database ? 'Open a table, or start a new query.' : 'No database connected.'}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
