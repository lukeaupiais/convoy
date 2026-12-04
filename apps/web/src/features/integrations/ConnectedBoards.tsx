import { useState } from 'react';
import { command } from '../../shared/api/runtime';
import type {
  Project,
  RuntimeState,
  SourceContainer,
  TicketConnection,
  TicketImportBinding,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { formatDateTime } from '../../shared/lib/time';
import { Select } from '../../shared/ui/Select';
import { SourcePicker } from './SourcePicker';
import { SourceMappings, projectColumns } from './SourceMappings';
import './connected-boards.css';

type App = 'clickup' | 'linear' | 'github-issues';
const apps: Record<App, { name: string; prefix: string; hint: string }> = {
  clickup: { name: 'ClickUp', prefix: 'CONVOY_CLICKUP_TOKEN_', hint: 'a Space, Folder or List' },
  linear: { name: 'Linear', prefix: 'CONVOY_LINEAR_TOKEN_', hint: 'a Team or one of its Projects' },
  'github-issues': { name: 'GitHub Issues', prefix: 'CONVOY_GITHUB_TOKEN_', hint: 'a repository' },
};
const where = (connection: TicketConnection) =>
  connection.provider === 'github-issues'
    ? connection.repository
    : connection.provider === 'custom-http'
      ? connection.manifest.connection.baseUrl
      : (connection.scope?.name ?? connection.name);

/**
 * The boards this project mirrors, like Jira's connected apps: each points at any container in
 * ClickUp, Linear or GitHub, and its tickets land on this project's board with status kept both ways.
 */
export function ConnectedBoards({ state, project }: { state: RuntimeState; project: Project }) {
  const [adding, setAdding] = useState(false);
  const bindings = (state.ticketImportBindings ?? []).filter((b) => b.projectId === project.id);
  return (
    <div className="connected-boards">
      <h1 className="sr-only">Connected boards</h1>
      <div className="connected-boards-head">
        <div>
          <h2>Connected boards</h2>
          <p>
            Tickets from these boards appear on {project.name}’s board. Moving a ticket moves it
            there too.
          </p>
        </div>
        {!adding && (
          <button type="button" className="primary" onClick={() => setAdding(true)}>
            Connect a board
          </button>
        )}
      </div>
      {adding && <AddBoard project={project} onDone={() => setAdding(false)} />}
      {bindings.length === 0 && !adding && (
        <p className="connected-boards-empty">No boards connected yet.</p>
      )}
      {bindings.map((binding) => {
        const connection = state.ticketConnections?.find((c) => c.id === binding.connectionId);
        return connection ? (
          <ConnectedBoard
            key={binding.id}
            state={state}
            binding={binding}
            connection={connection}
          />
        ) : null;
      })}
    </div>
  );
}

function ConnectedBoard({
  state,
  binding,
  connection,
}: {
  state: RuntimeState;
  binding: TicketImportBinding;
  connection: TicketConnection;
}) {
  const [mapping, setMapping] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const linked = state.tickets.filter((t) =>
    t.externalLinks?.some((link) => link.connectionId === connection.id),
  ).length;
  const app = apps[connection.provider as App]?.name ?? 'Custom source';
  // A status whose column no board has any more, or a column moves can't set, needs a choice.
  const columns = projectColumns(state, binding.projectId);
  const unmapped =
    Object.values(connection.statusMap ?? {}).filter((column) => !columns.includes(column)).length +
    (connection.statusTargets
      ? columns.filter((column) => !connection.statusTargets?.[column]).length
      : 0);
  async function run(label: string, action: () => Promise<string>) {
    setBusy(label);
    setMessage('');
    setError('');
    try {
      setMessage(await action());
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy('');
    }
  }
  const sync = () =>
    run('sync', async () => {
      const { result } = await command('syncTicketImportBinding', { id: binding.id, limit: 100 });
      return `Synced ${result.imported} new and ${result.updated} updated tickets.`;
    });
  const pause = () =>
    run('pause', async () => {
      await command('saveTicketImportBinding', {
        id: binding.id,
        revision: binding.revision,
        connectionId: connection.id,
        projectId: binding.projectId,
        name: binding.name,
        workType: binding.workType,
        enabled: !binding.enabled,
      });
      return binding.enabled ? 'Paused. Nothing syncs until you resume.' : 'Resumed.';
    });
  return (
    <article className="connected-board">
      <header>
        <div>
          <strong>
            {app} · {where(connection)}
          </strong>
          <span className={`connected-board-state ${binding.enabled ? 'is-on' : ''}`}>
            {binding.enabled && connection.enabled ? 'Connected' : 'Paused'}
          </span>
        </div>
        <div className="connected-board-actions">
          <button
            type="button"
            className="secondary"
            disabled={!!busy || !binding.enabled || !connection.enabled}
            onClick={sync}
          >
            {busy === 'sync' ? 'Syncing…' : 'Sync now'}
          </button>
          <button
            type="button"
            className="secondary"
            aria-expanded={mapping}
            onClick={() => setMapping(!mapping)}
          >
            {mapping ? 'Close mapping' : 'Mapping'}
          </button>
          <button type="button" className="secondary" disabled={!!busy} onClick={pause}>
            {binding.enabled ? 'Pause' : 'Resume'}
          </button>
        </div>
      </header>
      <p className="connected-board-meta">
        {linked} tickets
        {binding.lastSyncedAt && <> · Last synced {formatDateTime(binding.lastSyncedAt)}</>}
        {binding.pollIntervalMinutes ? (
          <> · Checks every {binding.pollIntervalMinutes} min</>
        ) : (
          <> · Syncs when you ask</>
        )}
      </p>
      {unmapped > 0 && !mapping && (
        <p className="connected-board-warning">
          {unmapped === 1 ? '1 status needs' : `${unmapped} statuses need`} a column.{' '}
          <button type="button" className="link-button" onClick={() => setMapping(true)}>
            Map now
          </button>
        </p>
      )}
      {mapping && (
        <SourceMappings
          key={connection.revision}
          state={state}
          connection={connection}
          projectId={binding.projectId}
        />
      )}
      {binding.lastError && <p role="alert">{binding.lastError}</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

function AddBoard({ project, onDone }: { project: Project; onDone: () => void }) {
  const [app, setApp] = useState<App>('clickup');
  const [credentialEnv, setCredentialEnv] = useState(`${apps.clickup.prefix}MAIN`);
  const [browsing, setBrowsing] = useState(false);
  const [path, setPath] = useState<SourceContainer[]>([]);
  const [lists, setLists] = useState<SourceContainer[]>([]);
  const [listId, setListId] = useState('');
  const [repository, setRepository] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const chosen = path.at(-1);
  const name = app === 'github-issues' ? repository : path.map((item) => item.name).join(' › ');
  function pick(next: App) {
    setApp(next);
    setCredentialEnv(`${apps[next].prefix}MAIN`);
    setPath([]);
    setBrowsing(false);
  }
  async function choose(next: SourceContainer[]) {
    setPath(next);
    setBrowsing(false);
    const target = next.at(-1)!;
    // ClickUp creates tasks in a List: a Space or Folder needs one chosen for new tickets.
    if (app !== 'clickup' || target.kind === 'list') return setListId(target.id);
    const found: SourceContainer[] = [];
    const walk = async (parent: SourceContainer) => {
      const { result } = await command('browseTicketSource', {
        organizationId: project.organizationId,
        provider: 'clickup',
        credentialEnv,
        parent,
      });
      for (const item of result.items)
        if (item.kind === 'list') found.push(item);
        else if (item.kind === 'folder') await walk(item);
    };
    try {
      await walk(target);
      setLists(found);
      setListId(found[0]?.id ?? '');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  async function connect() {
    setBusy(true);
    setError('');
    try {
      const base = { organizationId: project.organizationId, name, credentialEnv };
      const scope = chosen && {
        kind: chosen.kind as 'team' | 'project' | 'space' | 'folder' | 'list',
        id: chosen.id,
        name,
      };
      const { result: connection } =
        app === 'github-issues'
          ? await command('saveTicketConnection', { ...base, provider: app, repository })
          : app === 'linear'
            ? await command('saveTicketConnection', {
                ...base,
                provider: app,
                teamId: chosen!.teamId ?? chosen!.id,
                scope,
              })
            : await command('saveTicketConnection', {
                ...base,
                provider: app,
                listId,
                workspaceId: chosen!.workspaceId,
                scope,
              });
      const { result: binding } = await command('saveTicketImportBinding', {
        connectionId: connection.id,
        projectId: project.id,
        name,
        workType: 'task',
        pollIntervalMinutes: 1,
      });
      await command('syncTicketImportBinding', { id: binding.id, limit: 100 });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  const ready =
    credentialEnv.startsWith(apps[app].prefix) &&
    (app === 'github-issues' ? /^[\w.-]+\/[\w.-]+$/.test(repository) : !!chosen && !!listId);
  return (
    <section className="connected-board add-board" aria-label="Connect a board">
      <div className="add-board-apps" role="radiogroup" aria-label="App">
        {(Object.keys(apps) as App[]).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="board-app"
              checked={app === value}
              onChange={() => pick(value)}
            />
            {apps[value].name}
          </label>
        ))}
      </div>
      <div className="add-board-fields">
        <label>
          Token variable
          <input
            value={credentialEnv}
            onChange={(e) => setCredentialEnv(e.target.value.toUpperCase())}
            spellCheck={false}
          />
          <span className="field-hint">
            Set it where Convoy runs, before you browse. Names start with {apps[app].prefix}.
          </span>
        </label>
        {app === 'github-issues' ? (
          <label>
            Repository
            <input
              value={repository}
              placeholder="owner/name"
              onChange={(e) => setRepository(e.target.value.trim())}
            />
          </label>
        ) : (
          <div className="add-board-from">
            <span>Bring in tickets from</span>
            <button
              type="button"
              className="secondary"
              disabled={!credentialEnv.startsWith(apps[app].prefix)}
              onClick={() => setBrowsing(!browsing)}
            >
              {name || `Choose ${apps[app].hint}`}
            </button>
          </div>
        )}
        {app === 'clickup' && chosen && chosen.kind !== 'list' && (
          <label>
            New tickets go to
            <Select value={listId} onChange={(e) => setListId(e.target.value)}>
              {lists.map((list) => (
                <option key={list.id} value={list.id}>
                  {list.name}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      {browsing && app !== 'github-issues' && (
        <SourcePicker
          organizationId={project.organizationId}
          provider={app}
          credentialEnv={credentialEnv}
          onChoose={(next) => void choose(next)}
        />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="connected-board-actions">
        <button type="button" className="primary" disabled={!ready || busy} onClick={connect}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        <button type="button" className="secondary" onClick={onDone}>
          Cancel
        </button>
      </div>
      <p className="field-hint">
        Statuses, types and levels are matched by name on the first sync. You can change them after.
      </p>
    </section>
  );
}
