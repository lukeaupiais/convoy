import { useState } from 'react';
import { command } from '../../shared/api/runtime';
import type { Placement, Project, RuntimeState, Ticket } from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { ListInput } from '../../shared/ui/ListInput';
import { errorMessage } from '../../shared/lib/error';
import { folderRunners, runnerFor } from './code-folder';

const runnerTools = [
  ['read_file', 'Read files'],
  ['list_files', 'List files'],
  ['search_files', 'Search files'],
  ['inspect_repository', 'Check the repository'],
  ['write_file', 'Write files'],
  ['apply_patch', 'Patch files'],
  ['shell', 'Run commands'],
  ['start_command', 'Start background commands'],
  ['command_status', 'Check commands'],
  ['read_command_output', 'Read command output'],
  ['send_command_input', 'Send command input'],
  ['stop_command', 'Stop commands'],
] as const;
export function PlacementEditor({
  state,
  target,
  ticket = false,
}: {
  state: RuntimeState;
  target: Project | Ticket;
  ticket?: boolean;
}) {
  const [value, setValue] = useState<Placement>(() => structuredClone(target.placement));
  const [revision, setRevision] = useState(target.revision);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const patch = (p: Partial<Placement>) => setValue((v) => ({ ...v, ...p }));
  async function save() {
    setWorking(true);
    setMessage('');
    setError('');
    try {
      const input = ticket
        ? { taskId: Number(target.id), revision, placement: value }
        : { projectId: String(target.id), revision, placement: value };
      const response = await command('setPlacement', input);
      setRevision(response.result.revision);
      setMessage('Saved. Existing workspaces stay where they are.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }
  const runners = folderRunners(state, ticket ? undefined : (target as Project).organizationId);
  const pinned =
    value.mode === 'pinned' ? runners.find((runner) => runner.id === value.runnerId) : undefined;
  const [folder, setFolder] = useState(pinned?.repository ?? '');
  async function chooseFolder() {
    const repository = folder.trim();
    if (!repository) return;
    setWorking(true);
    setMessage('');
    setError('');
    try {
      const runnerId = await runnerFor(state, runners, String(target.id), repository);
      const placement: Placement = { ...value, mode: 'pinned', runnerId };
      const response = await command('setPlacement', {
        projectId: String(target.id),
        revision,
        placement,
      });
      setValue(placement);
      setRevision(response.result.revision);
      setMessage('Agents now work in this folder.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }
  const form = (
    <>
      <div className="runtime-form">
        <label>
          Run on
          <Select
            value={value.mode}
            onChange={(e) => patch({ mode: e.target.value as Placement['mode'] })}
          >
            {ticket && <option value="inherit">Project default</option>}
            <option value="none">Text replies only</option>
            <option value="pinned">A specific runner</option>
            <option value="pool">Any runner in a pool</option>
          </Select>
        </label>
        {value.mode === 'pinned' && (
          <label>
            Runner
            <Select
              value={value.runnerId ?? ''}
              onChange={(e) => patch({ runnerId: e.target.value })}
            >
              <option value="">Select runner</option>
              {state.runners.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ·{' '}
                  {state.environments.find((e) => e.id === r.environmentId)?.name ??
                    'Unavailable environment'}
                </option>
              ))}
            </Select>
          </label>
        )}
        {value.mode === 'pool' && (
          <>
            <label>
              Runner pool
              <Select
                value={value.poolId ?? ''}
                onChange={(e) => patch({ poolId: e.target.value })}
              >
                <option value="">Select pool</option>
                {state.runnerPools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              Choose by
              <Select
                value={value.strategy ?? 'least-loaded'}
                onChange={(e) => patch({ strategy: e.target.value })}
              >
                <option value="least-loaded">Least busy</option>
                <option value="priority">Pool order</option>
              </Select>
            </label>
          </>
        )}
        {['pinned', 'pool'].includes(value.mode) && (
          <>
            <label>
              Runner labels
              <ListInput
                value={value.requiredTags ?? []}
                placeholder="gpu, linux"
                onChange={(requiredTags) => patch({ requiredTags })}
              />
              <span className="field-hint">
                Separate labels with commas. Only runners with every label are used.
              </span>
            </label>
            <fieldset>
              <legend>Runner must have</legend>
              {runnerTools.map(([tool, label]) => (
                <label key={tool}>
                  <input
                    type="checkbox"
                    checked={(value.requiredTools ?? []).includes(tool)}
                    onChange={(e) =>
                      patch({
                        requiredTools: e.target.checked
                          ? [...(value.requiredTools ?? []), tool]
                          : (value.requiredTools ?? []).filter((t) => t !== tool),
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <label>
              Preferred environment
              <Select
                value={value.preferEnvironmentIds?.[0] ?? ''}
                onChange={(e) =>
                  patch({ preferEnvironmentIds: e.target.value ? [e.target.value] : [] })
                }
              >
                <option value="">No preference</option>
                {state.environments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </label>
          </>
        )}
      </div>
      <div className="runtime-toolbar">
        <button className="secondary" disabled={working} onClick={save}>
          {working ? 'Saving…' : 'Save'}
        </button>
        <button
          className="secondary"
          onClick={() => {
            setValue(structuredClone(target.placement));
            setRevision(target.revision);
            setError('');
            setMessage('Changes undone.');
          }}
        >
          Undo changes
        </button>
      </div>
    </>
  );
  const status = (
    <>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
  // A ticket overrides the project's choice, so it keeps the full form.
  if (ticket)
    return (
      <div className="placement-editor">
        {form}
        {status}
      </div>
    );
  // A project starts from its code folder; pools, labels and tools wait behind More options.
  return (
    <div className="placement-editor settings-rows">
      <div className="settings-row">
        <span>Code folder</span>
        <span className="code-folder-value">
          <form
            className="code-folder-form"
            onSubmit={(event) => {
              event.preventDefault();
              void chooseFolder();
            }}
          >
            <input
              aria-label="Code folder"
              value={folder}
              list="placement-code-folders"
              placeholder="/home/you/code/project"
              spellCheck={false}
              onChange={(event) => setFolder(event.target.value)}
            />
            <datalist id="placement-code-folders">
              {[...new Set(runners.map((runner) => runner.repository))].map((path) => (
                <option key={path} value={path} />
              ))}
            </datalist>
            <button
              className="secondary"
              disabled={working || !folder.trim() || folder.trim() === pinned?.repository}
            >
              {working ? 'Checking…' : 'Use this folder'}
            </button>
          </form>
          <small>
            {pinned
              ? `Agents work on a copy of this folder on ${state.environments.find((e) => e.id === pinned.environmentId)?.name ?? pinned.name}${pinned.online ? '' : ', which is offline'}.`
              : value.mode === 'pool'
                ? 'Agents run on any runner in a pool. See More options.'
                : 'Agents reply in text until you choose a folder. They work on a copy, never the folder itself.'}
          </small>
        </span>
      </div>
      {status}
      <details className="disclosure settings-more">
        <summary>More options: text replies only, runner pools, labels and tools</summary>
        {form}
      </details>
    </div>
  );
}
