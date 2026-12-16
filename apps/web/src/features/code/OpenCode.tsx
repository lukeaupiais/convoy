import { useState } from 'react';
import { Folder, Monitor, SquareTerminal } from 'lucide-react';
import { command, type RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { runnerFor } from '../projects';

export type RecentFolder = { runnerId: string; path: string };

/**
 * Open code, as VS Code's welcome page: a folder on this computer or on a computer over
 * SSH, or one you opened before. Agents keep their own worktrees of whatever you open.
 */
export function OpenCode({
  state,
  projectId,
  recent,
  computer,
  open,
  cancel,
}: {
  state: RuntimeState;
  projectId: string;
  recent: RecentFolder[];
  computer: (runnerId: string) => string;
  open: (runnerId: string) => void;
  cancel?: () => void;
}) {
  const [where, setWhere] = useState<'local' | 'ssh'>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const local = state.environments.find((value) => value.kind === 'local' && value.enabled);
  const ssh = state.environments.filter((value) => value.kind === 'ssh' && value.enabled);
  const known = (environmentId?: string) => [
    ...new Set(
      state.runners
        .filter((runner) => !environmentId || runner.environmentId === environmentId)
        .map((runner) => runner.repository),
    ),
  ];

  async function submit(form: FormData) {
    const path = String(form.get('path') ?? '').trim();
    const environmentId = String(form.get('environment') ?? '') || local?.id;
    if (!path) return setError('Type the folder’s path.');
    setBusy(true);
    setError('');
    try {
      // Your folder runs Code as you once trusted, so its runner may run on the computer itself.
      const runnerId = await runnerFor(
        state,
        state.runners,
        projectId,
        path,
        environmentId,
        'trusted',
      );
      // A project's first folder is also where its agents work, as in New project.
      const project = state.projects.find((value) => value.id === projectId);
      if (project?.placement.mode === 'none')
        await command('setPlacement', {
          projectId,
          revision: project.revision,
          placement: { mode: 'pinned', runnerId },
        });
      open(runnerId);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const form = (environmentId?: string) => (
    <form
      className="open-code-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(new FormData(event.currentTarget));
      }}
    >
      {where === 'ssh' && (
        <Select name="environment" aria-label="Computer" defaultValue={ssh[0]?.id}>
          {ssh.map((environment) => (
            <option key={environment.id} value={environment.id}>
              {environment.name}
            </option>
          ))}
        </Select>
      )}
      <input
        name="path"
        aria-label="Folder"
        list="open-code-folders"
        placeholder="/home/you/code/project"
        spellCheck={false}
        autoFocus
      />
      <datalist id="open-code-folders">
        {known(environmentId).map((path) => (
          <option key={path} value={path} />
        ))}
      </datalist>
      <button className="primary" disabled={busy}>
        Open
      </button>
    </form>
  );

  return (
    <div className="open-code">
      <h1>Open code</h1>
      <p>Pick a folder for yourself. Agents keep their own worktrees.</p>
      <div className="open-code-ways">
        <button type="button" aria-expanded={where === 'local'} onClick={() => setWhere('local')}>
          <Monitor size={18} />
          <strong>Folder on this computer</strong>
          <small>{local?.name ?? 'This computer'}</small>
        </button>
        {where === 'local' && form(local?.id)}
        <button type="button" aria-expanded={where === 'ssh'} onClick={() => setWhere('ssh')}>
          <SquareTerminal size={18} />
          <strong>Folder over SSH</strong>
          <small>Any Linux machine you can sign in to</small>
        </button>
        {where === 'ssh' &&
          (ssh.length ? (
            form()
          ) : (
            <p className="open-code-none">
              No computers over SSH yet. <a href="#/settings/environments">Connect over SSH</a>
            </p>
          ))}
      </div>
      {error && (
        <p className="code-error" role="alert">
          {error}
        </p>
      )}
      {recent.length > 0 && (
        <>
          <h2>Recent</h2>
          <div className="open-code-recent">
            {recent.map((folder) => (
              <button key={folder.runnerId} type="button" onClick={() => open(folder.runnerId)}>
                <Folder size={16} />
                <strong>{folder.path.split(/[\\/]/).filter(Boolean).at(-1) ?? folder.path}</strong>
                <code>{folder.path}</code>
                <small>{computer(folder.runnerId)}</small>
              </button>
            ))}
          </div>
        </>
      )}
      {cancel && (
        <button type="button" className="open-code-cancel" onClick={cancel}>
          Back to the folder you had open
        </button>
      )}
    </div>
  );
}
