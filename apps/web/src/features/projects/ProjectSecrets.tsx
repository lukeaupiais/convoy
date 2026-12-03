import { useState } from 'react';
import { command } from '../../shared/api/runtime';
import type { Project, ProjectSecret, RuntimeState } from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { Menu } from '../../shared/ui/Menu';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { formatDateTime } from '../../shared/lib/time';
import { errorMessage } from '../../shared/lib/error';
import './project-secrets.css';

/** What the form is doing: adding a secret, or one change to an existing one. */
type Editing = { kind: 'add' } | { kind: 'value' | 'environments'; secret: ProjectSecret };

/** Project secrets, like GitHub Actions secrets: names are listed, values are write-only. */
export function ProjectSecrets({ state, project }: { state: RuntimeState; project: Project }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const secrets = (state.projectSecrets ?? [])
    .filter((secret) => secret.projectId === project.id)
    .sort((a, b) => a.name.localeCompare(b.name));
  const environmentName = (id: string) =>
    state.environments.find((environment) => environment.id === id)?.name;
  const environments = (secret: ProjectSecret) =>
    secret.environmentIds.length
      ? secret.environmentIds.map(environmentName).filter(Boolean).join(', ') || 'None'
      : 'All';
  const who = (actor: ProjectSecret['updatedBy']) => {
    if (actor.kind === 'system') return 'Convoy';
    if (actor.kind !== 'user') return actor.id;
    if (actor.id === state.currentUser?.id) return 'you';
    return (
      state.projectMembers?.find((member) => member.userId === actor.id)?.displayName ?? 'someone'
    );
  };
  async function remove(secret: ProjectSecret) {
    if (
      !(await confirmAction(`Delete ${secret.name}? Agents in this project lose it right away.`, {
        confirmLabel: 'Delete',
      }))
    )
      return;
    setError('');
    try {
      await command('deleteProjectSecret', { id: secret.id });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  return (
    <div className="project-secrets">
      <h1 className="sr-only">Secrets</h1>
      <div className="project-secrets-head">
        <div>
          <h2>Secrets</h2>
          <p>
            Agents working on this project get these as environment variables.
            <br />
            Values are encrypted and can’t be viewed after you save them. They show as *** in logs.
          </p>
        </div>
        {editing?.kind !== 'add' && (
          <button className="primary" type="button" onClick={() => setEditing({ kind: 'add' })}>
            Add secret
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {editing?.kind === 'add' && (
        <SecretForm
          key="add"
          state={state}
          editing={editing}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={async (input) => {
            setBusy(true);
            try {
              await command('saveProjectSecret', { projectId: project.id, ...input });
              setEditing(null);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {secrets.length ? (
        <table className="project-secrets-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Environments</th>
              <th scope="col">Updated</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {secrets.map((secret) =>
              editing && editing.kind !== 'add' && editing.secret.id === secret.id ? (
                <tr key={secret.id}>
                  <td colSpan={4}>
                    <SecretForm
                      state={state}
                      editing={editing}
                      busy={busy}
                      onCancel={() => setEditing(null)}
                      onSave={async (input) => {
                        setBusy(true);
                        try {
                          await command('saveProjectSecret', {
                            id: secret.id,
                            revision: secret.revision,
                            ...input,
                          });
                          setEditing(null);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={secret.id}>
                  <td className="project-secret-name">{secret.name}</td>
                  <td>{environments(secret)}</td>
                  <td>
                    {formatDateTime(secret.updatedAt)} by {who(secret.updatedBy)}
                  </td>
                  <td className="project-secret-actions">
                    <Menu label={`${secret.name} actions`}>
                      <button type="button" onClick={() => setEditing({ kind: 'value', secret })}>
                        Replace value…
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing({ kind: 'environments', secret })}
                      >
                        Change environments…
                      </button>
                      <button type="button" className="danger" onClick={() => void remove(secret)}>
                        Delete
                      </button>
                    </Menu>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      ) : (
        editing?.kind !== 'add' && <p className="muted">No secrets yet.</p>
      )}
    </div>
  );
}

function SecretForm({
  state,
  editing,
  busy,
  onSave,
  onCancel,
}: {
  state: RuntimeState;
  editing: Editing;
  busy: boolean;
  onSave: (input: { name?: string; value?: string; environmentIds: string[] }) => Promise<void>;
  onCancel: () => void;
}) {
  const existing = editing.kind === 'add' ? undefined : editing.secret;
  const [some, setSome] = useState(Boolean(existing?.environmentIds.length));
  const [error, setError] = useState('');
  const asksValue = editing.kind !== 'environments';
  return (
    <form
      className="project-secret-form runtime-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const environmentIds = some ? form.getAll('environmentId').map(String) : [];
        if (some && !environmentIds.length) {
          setError('Choose at least one environment, or make it available on all of them.');
          return;
        }
        setError('');
        try {
          await onSave({
            ...(existing ? {} : { name: String(form.get('name') ?? '').trim() }),
            ...(asksValue ? { value: String(form.get('value') ?? '') } : {}),
            environmentIds,
          });
        } catch (caught) {
          setError(errorMessage(caught));
        }
      }}
    >
      {existing ? (
        <strong className="project-secret-name">{existing.name}</strong>
      ) : (
        <label>
          Name
          <input
            name="name"
            className="project-secret-name"
            required
            autoComplete="off"
            spellCheck={false}
            pattern="[A-Za-z_][A-Za-z0-9_]*"
            placeholder="API_KEY"
          />
          <span className="field-hint">Letters, numbers and underscores, like API_KEY.</span>
        </label>
      )}
      {asksValue && (
        <label>
          {existing ? 'New value' : 'Value'}
          <textarea
            name="value"
            className="project-secret-value"
            required
            rows={3}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      )}
      {editing.kind !== 'value' && (
        <>
          <label>
            Environments
            <Select
              value={some ? 'some' : 'all'}
              onChange={(event) => setSome(event.target.value === 'some')}
            >
              <option value="all">All environments</option>
              <option value="some">Only some environments</option>
            </Select>
          </label>
          {some && (
            <fieldset className="project-secret-environments">
              <legend className="sr-only">Environments</legend>
              {state.environments.map((environment) => (
                <label key={environment.id}>
                  <input
                    type="checkbox"
                    name="environmentId"
                    value={environment.id}
                    defaultChecked={existing?.environmentIds.includes(environment.id)}
                  />
                  {environment.name}
                </label>
              ))}
              {!state.environments.length && (
                <p className="field-hint">No environments yet. Add one in Environments.</p>
              )}
            </fieldset>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="project-secret-buttons">
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : existing ? 'Save' : 'Add secret'}
        </button>
        <button className="secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
