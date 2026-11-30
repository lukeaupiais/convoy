import { useState } from 'react';
import { command } from '../../shared/api/runtime';
import type { Placement, Project, RuntimeState, Ticket } from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { ListInput } from '../../shared/ui/ListInput';
import { errorMessage } from '../../shared/lib/error';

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
  return (
    <div className="placement-editor">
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
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
