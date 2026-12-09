import { useState, type ReactNode } from 'react';
import { SkillDirectories } from './SkillDirectories';
import './environment-settings.css';
import { command, type RuntimeAction } from '../../shared/api/runtime';
import type { Environment, RuntimeState } from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { formatDateTime } from '../../shared/lib/time';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';
import { parseList } from '../../shared/lib/list';
const split = (v: FormDataEntryValue | null) => parseList(String(v ?? ''));
type ActInput = { id?: string; runnerId?: string; [field: string]: unknown };
/** What a runner may touch, in the same words wherever it is chosen or shown. */
const accessModeLabels = {
  contained: 'Stay in the workspace',
  trusted: 'Full computer access',
} as const;
const accessModeOptions = Object.entries(accessModeLabels).map(([value, label]) => (
  <option key={value} value={value}>
    {label}
  </option>
));

export function EnvironmentSettings({ state }: { state: RuntimeState }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  // The action and item being saved, so only that form's button says it is saving.
  const [pending, setPending] = useState('');
  // The add form that is open: one at a time, under its section's heading.
  const [adding, setAdding] = useState<'' | 'environment' | 'runner' | 'ssh' | 'pool'>('');
  const working = pending !== '';
  const environmentName = (id: string) =>
    state.environments.find((e) => e.id === id)?.name ?? 'Unavailable environment';
  const saving = (action: RuntimeAction, id = '') => pending === `${action}:${id}`;
  // An add form closes and clears once its item is saved, so it is ready for the next one.
  const add = (what: typeof adding, label: string) => (
    <button
      type="button"
      className={`settings-link${adding === what ? ' is-quiet' : ''}`}
      aria-expanded={adding === what}
      onClick={() => setAdding(adding === what ? '' : what)}
    >
      {label}
    </button>
  );
  async function act(action: RuntimeAction, input: ActInput, addForm?: HTMLFormElement) {
    setPending(`${action}:${input.id ?? input.runnerId ?? ''}`);
    setMessage('');
    setError('');
    try {
      await command(action, input);
      setMessage('Configuration saved.');
      if (addForm) setAdding('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending('');
    }
  }
  return (
    <div className="environment-settings">
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <h2>
        Environments
        <span className="settings-heading-actions">{add('environment', 'Add environment')}</span>
      </h2>
      {adding === 'environment' && (
        <div className="environment-add">
          <EnvironmentForm act={act} working={working} saving={saving('saveEnvironment')} />
        </div>
      )}
      {!state.environments.length && (
        <p className="muted">
          No environments yet. An environment is a computer agents work on, such as this one or a
          server you reach over SSH.
        </p>
      )}
      {state.environments.map((e) => (
        <details key={e.id} className="disclosure runtime-details">
          <summary>
            <span className="environment-row-name">{e.name}</span>
            <span className="environment-row-meta">
              {e.kind === 'ssh' ? 'SSH' : 'Local'} · {e.load} of {e.maxConcurrent} running
              {!e.enabled && ' · not accepting work'}
            </span>
          </summary>
          <EnvironmentForm
            key={e.revision}
            value={e}
            act={act}
            working={working}
            saving={saving('saveEnvironment', e.id)}
          />
        </details>
      ))}
      <h2>
        Runners
        <span className="settings-heading-actions">
          {add('ssh', 'Connect over SSH')}
          {add('runner', 'Add runner')}
        </span>
      </h2>
      {!state.runners.length && (
        <p className="muted">
          No runners yet. A runner is a repository on an environment that agents can work in.
        </p>
      )}
      {state.runners.map((r) => (
        <details key={r.id} className="disclosure runtime-details">
          <summary>
            <span
              className={`environment-row-dot${r.online ? ' is-online' : ''}`}
              title={r.online ? 'Online' : 'Offline'}
            />
            <span className="environment-row-name">{r.name}</span>
            <span className="environment-row-meta">
              {environmentName(r.environmentId)} · {r.load} of {r.maxConcurrent} running ·{' '}
              {r.online ? 'online' : 'offline'}
            </span>
          </summary>
          <p>
            {r.repository} · {accessModeLabels[r.accessMode]} · {r.capabilities.tools.join(', ')}
          </p>
          <p>Last checked {formatDateTime(r.checkedAt)}</p>
          <button
            className="secondary"
            disabled={working}
            onClick={() => act('probeRunner', { runnerId: r.id })}
          >
            {saving('probeRunner', r.id) ? 'Checking…' : 'Check now'}
          </button>
          <form
            className="runtime-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void act('updateRunner', {
                runnerId: r.id,
                revision: r.revision,
                name: f.get('name'),
                maxConcurrent: Number(f.get('capacity')),
                tags: split(f.get('tags')),
                projectIds: f.getAll('projectId'),
                accessMode: f.get('accessMode'),
                enabled: f.get('enabled') === 'on',
              });
            }}
          >
            <label>
              Name
              <input name="name" defaultValue={r.name} required />
            </label>
            <label>
              Most runs at once
              <input
                name="capacity"
                type="number"
                min={1}
                max={32}
                defaultValue={r.maxConcurrent}
              />
            </label>
            <label>
              Labels
              <input name="tags" defaultValue={r.tags.join(',')} />
            </label>
            <label>
              What agents can do here
              <Select name="accessMode" defaultValue={r.accessMode ?? 'contained'}>
                {accessModeOptions}
              </Select>
            </label>
            {r.accessMode === 'trusted' && (
              <p className="muted">
                “Full computer access” permissions can use this runner’s files and network. Other
                permissions stay contained.
              </p>
            )}
            <label>
              <input name="enabled" type="checkbox" defaultChecked={r.enabled} />
              Accept new work
            </label>
            <fieldset>
              <legend>Allowed projects</legend>
              {state.projects.map((p) => (
                <label key={p.id}>
                  <input
                    name="projectId"
                    type="checkbox"
                    value={p.id}
                    defaultChecked={r.projectIds.includes(p.id)}
                  />
                  {p.name}
                </label>
              ))}
            </fieldset>
            <button className="secondary" disabled={working}>
              {saving('updateRunner', r.id) ? 'Saving…' : 'Save runner'}
            </button>
          </form>
        </details>
      ))}
      {adding === 'runner' && (
        <div className="environment-add">
          <form
            className="runtime-form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              void act(
                'registerRunner',
                {
                  name: f.get('name'),
                  environmentId: f.get('environmentId'),
                  repository: f.get('repository'),
                  projectIds: f.getAll('projectId'),
                  accessMode: f.get('accessMode'),
                },
                form,
              );
            }}
          >
            <label>
              Name
              <input name="name" required />
            </label>
            <label>
              Environment
              <Select name="environmentId" required>
                <option value="">Select environment</option>
                {state.environments.map((e) => (
                  <option value={e.id} key={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
              {!state.environments.length && (
                <span className="field-hint">Add an environment above first.</span>
              )}
            </label>
            <label>
              Repository path
              <input name="repository" required placeholder="/srv/projects/my-project" />
            </label>
            <label>
              What agents can do here
              <Select name="accessMode" defaultValue="contained">
                {accessModeOptions}
              </Select>
              <span className="field-hint">
                The most this runner allows. Only runners with full computer access can take work
                that needs it.
              </span>
            </label>
            <fieldset>
              <legend>Allowed projects</legend>
              {state.projects.map((p) => (
                <label key={p.id}>
                  <input type="checkbox" name="projectId" value={p.id} />
                  {p.name}
                </label>
              ))}
            </fieldset>
            <button className="primary" disabled={working}>
              {saving('registerRunner') ? 'Checking…' : 'Check and add runner'}
            </button>
          </form>
        </div>
      )}
      {adding === 'ssh' && (
        <div className="environment-add">
          <form
            className="runtime-form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              void act(
                'connectRemote',
                {
                  host: f.get('host'),
                  repository: f.get('repository'),
                  projectIds: f.getAll('projectId'),
                },
                form,
              );
            }}
          >
            <label>
              SSH host
              <input name="host" placeholder="build-server" required />
            </label>
            <label>
              Repository path
              <input name="repository" placeholder="/srv/projects/my-project" required />
            </label>
            <fieldset>
              <legend>Allowed projects</legend>
              {state.projects.map((p) => (
                <label key={p.id}>
                  <input name="projectId" type="checkbox" value={p.id} />
                  {p.name}
                </label>
              ))}
            </fieldset>
            <p className="muted">
              Installs Convoy’s worker in your home directory on that host. It needs Linux (x64 or
              ARM64) but not Node, npm or root access. Keeping shell commands in the workspace needs
              Bubblewrap on the host. The runner starts with “Stay in the workspace”; you can change
              that afterwards.
            </p>
            <button className="primary" disabled={working}>
              {saving('connectRemote') ? 'Connecting…' : 'Connect'}
            </button>
          </form>
        </div>
      )}
      <h2>
        Runner pools
        <span className="settings-heading-actions">{add('pool', 'Add pool')}</span>
      </h2>
      {!state.runnerPools.length && (
        <p className="muted">
          No pools yet. A pool groups runners so work goes to whichever one is free.
        </p>
      )}
      {[...state.runnerPools, ...(adding === 'pool' ? [undefined] : [])].map((p) => (
        <PoolItem key={p?.id ?? 'new'} name={p?.name} runners={p?.runnerIds.length ?? 0}>
          <form
            className="runtime-form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              void act(
                'saveRunnerPool',
                {
                  id: p?.id,
                  revision: p?.revision,
                  name: f.get('name'),
                  runnerIds: f.getAll('runnerId'),
                },
                p ? undefined : form,
              );
            }}
          >
            <label>
              Pool name
              <input name="name" required defaultValue={p?.name} />
            </label>
            <fieldset>
              <legend>Runners (tried in this order)</legend>
              {state.runners.map((r) => (
                <label key={r.id}>
                  <input
                    name="runnerId"
                    type="checkbox"
                    value={r.id}
                    defaultChecked={p?.runnerIds.includes(r.id)}
                  />
                  {r.name} · {environmentName(r.environmentId)}
                </label>
              ))}
              {!state.runners.length && (
                <p className="field-hint">Add a runner first, then put it in a pool.</p>
              )}
            </fieldset>
            <button className="primary" disabled={working}>
              {saving('saveRunnerPool', p?.id) ? 'Saving…' : 'Save pool'}
            </button>
          </form>
        </PoolItem>
      ))}
      <SkillDirectories state={state} />
      <h2>Capacity</h2>
      <div className="settings-rows">
        <label className="settings-row">
          <span>Most runs at once</span>
          <span className="settings-row-value">
            <input
              key={state.scheduler.maxConcurrent}
              className="environment-capacity"
              type="number"
              min={1}
              max={32}
              defaultValue={state.scheduler.maxConcurrent}
              onBlur={(e) => {
                const value = Number(e.target.value);
                const valid = Number.isInteger(value) && value >= 1 && value <= 32;
                if (!valid) e.target.value = String(state.scheduler.maxConcurrent);
                else if (value !== state.scheduler.maxConcurrent)
                  void act('setScheduler', { maxConcurrent: value });
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <small>Across all environments. Saved when you leave the field.</small>
          </span>
        </label>
      </div>
    </div>
  );
}
/** A saved pool folds open to edit; a new one is its form alone, opened from the heading. */
function PoolItem({
  name,
  runners,
  children,
}: {
  name?: string;
  runners: number;
  children: ReactNode;
}) {
  if (name === undefined) return <div className="environment-add">{children}</div>;
  return (
    <details className="disclosure runtime-details">
      <summary>
        <span className="environment-row-name">{name}</span>
        <span className="environment-row-meta">{countLabel(runners, 'runner')}</span>
      </summary>
      {children}
    </details>
  );
}
function EnvironmentForm({
  value,
  act,
  working,
  saving,
}: {
  value?: Environment;
  act: (action: RuntimeAction, input: ActInput, addForm?: HTMLFormElement) => Promise<void>;
  working: boolean;
  saving: boolean;
}) {
  const [kind, setKind] = useState(value?.kind ?? 'ssh');
  return (
    <form
      className="runtime-form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        void act(
          'saveEnvironment',
          {
            id: value?.id,
            revision: value?.revision,
            name: f.get('name'),
            kind,
            host: kind === 'ssh' ? f.get('host') : undefined,
            maxConcurrent: Number(f.get('capacity')),
            tags: split(f.get('tags')),
            enabled: f.get('enabled') === 'on',
          },
          value ? undefined : form,
        );
      }}
    >
      <label>
        Name
        <input name="name" required defaultValue={value?.name} />
      </label>
      <label>
        Connects by
        <Select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="ssh">SSH</option>
          <option value="local">Local</option>
        </Select>
      </label>
      {kind === 'ssh' && (
        <label>
          SSH config alias
          <input name="host" required defaultValue={value?.host} placeholder="dev-eu-1" />
        </label>
      )}
      <label>
        Most runs at once
        <input
          name="capacity"
          type="number"
          min={1}
          max={32}
          defaultValue={value?.maxConcurrent ?? 4}
        />
      </label>
      <label>
        Labels
        <input name="tags" defaultValue={value?.tags.join(',')} placeholder="linux, isolated" />
      </label>
      <label>
        <input name="enabled" type="checkbox" defaultChecked={value?.enabled ?? true} />
        Accept new work
      </label>
      <button className="primary" disabled={working}>
        {saving ? 'Saving…' : value ? 'Save environment' : 'Add environment'}
      </button>
    </form>
  );
}
