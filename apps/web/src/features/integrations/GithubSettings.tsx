import { useEffect, useState } from 'react';
import { command, type GithubConnection, type RuntimeState } from '../../shared/api/runtime';
import { ListInput } from '../../shared/ui/ListInput';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';
import { formatDateTime } from '../../shared/lib/time';
import { confirmAction } from '../../shared/ui/ConfirmDialog';

const tokenHint =
  'The environment variable on the Convoy server that holds a fine-grained token with Pull requests: read and write, and Checks: read.';

function GithubCard({ connection, linked }: { connection: GithubConnection; linked: number }) {
  const [name, setName] = useState(connection.name);
  const [repositories, setRepositories] = useState(connection.repositories);
  const [credentialEnv, setCredentialEnv] = useState(connection.credentialEnv);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const working = pending !== '';
  useEffect(() => {
    setName(connection.name);
    setRepositories(connection.repositories);
    setCredentialEnv(connection.credentialEnv);
  }, [connection]);
  async function run(action: string, work: () => Promise<string | void>) {
    setPending(action);
    setMessage('');
    setError('');
    try {
      const done = await work();
      if (done) setMessage(done);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending('');
    }
  }
  const save = (enabled: boolean, action: string) =>
    run(action, async () => {
      await command('saveGithubConnection', {
        id: connection.id,
        revision: connection.revision,
        organizationId: connection.organizationId,
        name: name.trim(),
        repositories,
        credentialEnv: credentialEnv.trim(),
        enabled,
      });
      setEditing(false);
      return 'Connection saved.';
    });
  const status = !connection.enabled
    ? 'Off'
    : connection.lastError
      ? 'Sync failed'
      : connection.lastSyncedAt
        ? `Synced ${formatDateTime(connection.lastSyncedAt)}`
        : 'Not synced yet';
  return (
    <article className="integration-card">
      <header>
        <div className="integration-card-title">
          <span
            className={`integration-status-light ${connection.enabled && !connection.lastError ? 'is-enabled' : ''}`}
            aria-hidden="true"
          />
          <strong>{connection.name}</strong>
        </div>
        <div className="integration-actions">
          <span
            className={`integration-status ${connection.enabled && !connection.lastError ? 'is-enabled' : ''}`}
          >
            {status}
          </span>
          <button
            className="secondary"
            disabled={working || !connection.enabled}
            onClick={() =>
              void run('sync', async () => {
                await command('syncGithubConnection', { id: connection.id });
                return 'Synced.';
              })
            }
          >
            {pending === 'sync' ? 'Syncing…' : 'Sync now'}
          </button>
          <button
            className="secondary"
            disabled={working}
            onClick={() =>
              void run('test', async () => {
                const response = await command('probeGithubConnection', { id: connection.id });
                return `Signed in to GitHub as ${response.result.login}. ${countLabel(response.result.repositoryCount, 'repository', 'repositories')} reachable.`;
              })
            }
          >
            {pending === 'test' ? 'Testing…' : 'Test'}
          </button>
          <button
            className="secondary"
            disabled={working}
            aria-expanded={editing}
            onClick={() => setEditing((value) => !value)}
          >
            {editing ? 'Close' : 'Edit'}
          </button>
        </div>
      </header>
      <div className="integration-card-body">
        <span>{connection.repositories.join(', ')}</span>
        <span>·</span>
        <span>{countLabel(linked, 'linked pull request')}</span>
      </div>
      {connection.lastError && (
        <p role="alert" className="integration-card-message">
          {connection.lastError}
        </p>
      )}
      {editing && (
        <div className="integration-menu">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save(connection.enabled, 'edit');
            }}
          >
            <label>
              Name
              <input required value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label>
              Repositories
              <ListInput required value={repositories} onChange={setRepositories} />
            </label>
            <label>
              Token variable
              <input
                required
                value={credentialEnv}
                onChange={(event) => setCredentialEnv(event.target.value)}
              />
            </label>
            <div className="integration-actions">
              <button className="primary" disabled={working}>
                {pending === 'edit' ? 'Saving…' : 'Save'}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={working}
                onClick={() => void save(!connection.enabled, 'toggle')}
              >
                {connection.enabled ? 'Turn off' : 'Turn on'}
              </button>
              <button
                className="secondary"
                type="button"
                disabled={working || linked > 0}
                onClick={() =>
                  void run('delete', async () => {
                    if (
                      !(await confirmAction(`Delete ${connection.name}?`, {
                        confirmLabel: 'Delete',
                      }))
                    )
                      return;
                    await command('deleteGithubConnection', {
                      id: connection.id,
                      revision: connection.revision,
                    });
                  })
                }
              >
                Delete
              </button>
            </div>
          </form>
        </div>
      )}
      {message && (
        <p role="status" className="integration-card-message">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="integration-card-message">
          {error}
        </p>
      )}
    </article>
  );
}

/** GitHub connections that link pull requests to tickets. */
export function GithubSettings({
  state,
  organizationId,
}: {
  state: RuntimeState;
  organizationId?: string;
}) {
  const connections = (state.githubConnections ?? []).filter(
    (connection) => connection.organizationId === organizationId,
  );
  const [name, setName] = useState('');
  const [repositories, setRepositories] = useState<string[]>([]);
  const [credentialEnv, setCredentialEnv] = useState('CONVOY_GITHUB_TOKEN_MAIN');
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function add() {
    if (!organizationId) return;
    setAdding(true);
    setMessage('');
    setError('');
    try {
      await command('saveGithubConnection', {
        organizationId,
        name: name.trim(),
        repositories,
        credentialEnv: credentialEnv.trim(),
      });
      setName('');
      setRepositories([]);
      setMessage('GitHub connection saved. Test it, then sync to link pull requests.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setAdding(false);
    }
  }
  return (
    <div className="integration-workspace">
      <div className="integration-list">
        {connections.map((connection) => (
          <GithubCard
            key={connection.id}
            connection={connection}
            linked={
              (state.pullRequests ?? []).filter((pull) => pull.connectionId === connection.id)
                .length
            }
          />
        ))}
        {!connections.length && (
          <p>
            No GitHub connections yet. Add one to show pull requests on the tickets they mention.
          </p>
        )}
      </div>
      <details className="disclosure integration-add" id="add-github-connection">
        <summary>Add a GitHub connection</summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <label>
            Name
            <input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme GitHub"
            />
          </label>
          <label>
            Repositories
            <ListInput
              required
              value={repositories}
              onChange={setRepositories}
              placeholder="acme/app, acme/web"
            />
          </label>
          <label>
            Token variable
            <input
              required
              value={credentialEnv}
              onChange={(event) => setCredentialEnv(event.target.value)}
              aria-describedby="github-token-hint"
            />
            <small id="github-token-hint">{tokenHint}</small>
          </label>
          <button className="primary" disabled={adding}>
            {adding ? 'Adding…' : 'Add connection'}
          </button>
        </form>
      </details>
      {message && (
        <p role="status" className="integration-message">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="integration-message">
          {error}
        </p>
      )}
    </div>
  );
}
