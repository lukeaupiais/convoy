import { useState } from 'react';
import { SkillDirectories } from './SkillDirectories';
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
  const working = pending !== '';
  const environmentName = (id: string) =>
    state.environments.find((e) => e.id === id)?.name ?? 'Unavailable environment';
  const saving = (action: RuntimeAction, id = '') => pending === `${action}:${id}`;
  // An add form closes and clears once its item is saved, so it is ready for the next one.
  async function act(action: RuntimeAction, input: ActInput, addForm?: HTMLFormElement) {
    setPending(`${action}:${input.id ?? input.runnerId ?? ''}`);
    setMessage('');
    setError('');
    try {
      await command(action, input);
      setMessage('Configuration saved.');
      if (addForm) {
        addForm.reset();
        const details = addForm.closest('details');
        if (details) details.open = false;
      }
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
      <h2>Environments</h2>
      {!state.environments.length && (
        <p className="muted">
          No environments yet. An environment is a computer agents work on, such as this one or a
          server you reach over SSH.
        </p>
      )}
      {state.environments.map((e) => (
        <details key={e.id} className="disclosure runtime-details">
          <summary>
            {e.name} · {e.kind === 'ssh' ? 'SSH' : 'Local'} · {e.load} of {e.maxConcurrent} running
            {!e.enabled && ' · not accepting work'}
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
      <details className="disclosure runtime-details">
        <summary>Add environment</summary>
        <EnvironmentForm act={act} working={working} saving={saving('saveEnvironment')} />
      </details>
      <h2>Runners</h2>
      {!state.runners.length && (
        <p className="muted">
          No runners yet. A runner is a repository on an environment that agents can work in.
        </p>
      )}
      {state.runners.map((r) => (
        <details key={r.id} className="disclosure runtime-details">
          <summary>
            {[
              r.name,
              environmentName(r.environmentId),
              `${r.load} of ${r.maxConcurrent} running`,
              r.online ? 'online' : 'offline',
            ]
              .filter(Boolean)
              .join(' · ')}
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
      <details className="disclosure runtime-details">
        <summary>Add runner</summary>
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
              The most this runner allows. Only runners with full computer access can take work that
              needs it.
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
      </details>
      <details className="disclosure runtime-details">
        <summary>Add a runner over SSH</summary>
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
      </details>
      <h2>Runner pools</h2>
      {!state.runnerPools.length && (
        <p className="muted">
          No pools yet. A pool groups runners so work goes to whichever one is free.
        </p>
      )}
      {[...state.runnerPools, undefined].map((p) => (
        <details key={p?.id ?? 'new'} className="disclosure runtime-details">
          <summary>
            {p ? `${p.name} · ${countLabel(p.runnerIds.length, 'runner')}` : 'Add pool'}
          </summary>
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
        </details>
      ))}
      <SkillDirectories state={state} />
      <h2>Capacity</h2>
      <form
        className="runtime-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act('setScheduler', {
            maxConcurrent: Number(new FormData(e.currentTarget).get('capacity')),
          });
        }}
      >
        <label>
          Most runs at once
          <input
            name="capacity"
            type="number"
            min={1}
            max={32}
            defaultValue={state.scheduler.maxConcurrent}
          />
        </label>
        <button className="secondary" disabled={working}>
          {saving('setScheduler') ? 'Saving…' : 'Save capacity'}
        </button>
      </form>
    </div>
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
