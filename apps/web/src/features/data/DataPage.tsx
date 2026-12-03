import { ChevronDown, Plug, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  command,
  type DataTableSummary,
  type Project,
  type ProjectDatabase,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Menu } from '../../shared/ui/Menu';
import { ConnectDialog } from './ConnectDialog';
import { TableList, tableKey } from './TableList';
import { TableView } from './TableView';
import './data.css';

const ref = (table: DataTableSummary) => ({ schema: table.schema, name: table.name });

/** The project's database as TablePlus shows it: tables on the left, each opened as a tab. */
export function DataPage({
  project,
  runtimeAvailable,
}: {
  project: Project;
  runtimeAvailable: boolean;
}) {
  const database = project.database;
  const [sessionId, setSessionId] = useState<string>();
  const [connecting, setConnecting] = useState(false);
  const [tables, setTables] = useState<DataTableSummary[]>();
  const [tabs, setTabs] = useState<DataTableSummary[]>([]);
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

  async function connect(next: ProjectDatabase | null) {
    await command('setProjectDatabase', {
      projectId: project.id,
      revision: project.revision,
      database: next,
    });
    setConnecting(false);
  }
  const find = async () =>
    (await withControl((id) => command('findDatabases', { sessionId: id }))).result.databases;
  function openTable(table: DataTableSummary) {
    const key = tableKey(table);
    if (!tabs.some((tab) => tableKey(tab) === key)) setTabs([...tabs, table]);
    setActive(key);
  }

  if (!runtimeAvailable && !database) return <p className="data-empty">Reconnect to open Data.</p>;
  const tab = tabs.find((value) => tableKey(value) === active);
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
                  {database.source === 'env' ? database.display : database.path}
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
          current={database}
          connect={connect}
          close={database ? () => setConnecting(false) : undefined}
        />
      )}
      <div className="data-work">
        <TableList tables={database ? tables : []} active={active} open={openTable} />
        <section className="data-main" aria-label="Table">
          {tabs.length > 0 && (
            <div className="data-tabs" role="tablist">
              {tabs.map((value) => (
                <button
                  key={tableKey(value)}
                  role="tab"
                  aria-selected={tableKey(value) === active}
                  onClick={() => setActive(tableKey(value))}
                >
                  {value.name}
                </button>
              ))}
            </div>
          )}
          {error && (
            <p className="data-error" role="alert">
              {error}
            </p>
          )}
          {tab && database ? (
            <TableView
              key={tableKey(tab)}
              table={tab}
              readOnly={database.readOnly}
              load={async (input) =>
                (
                  await withControl((id) =>
                    command('dataTable', { sessionId: id, table: ref(tab), ...input }),
                  )
                ).result
              }
              describe={async () =>
                (
                  await withControl((id) =>
                    command('dataStructure', { sessionId: id, table: ref(tab) }),
                  )
                ).result
              }
            />
          ) : (
            !error && (
              <p className="data-empty">{database ? 'Open a table.' : 'No database connected.'}</p>
            )
          )}
        </section>
      </div>
    </div>
  );
}
