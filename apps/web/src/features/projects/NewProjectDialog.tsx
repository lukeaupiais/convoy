import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { Project, Runner, RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import './new-project-dialog.css';

/** Where a new project goes after it is made: its board, or the screen that imports one. */
export type NewProjectStart = 'empty' | 'import';

/**
 * The runner that works in a folder for a new project: the one already on that folder gains
 * the project; otherwise this computer starts one there, as the agent setup does.
 */
async function runnerFor(
  state: RuntimeState,
  runners: Runner[],
  projectId: string,
  repository: string,
) {
  const existing = runners.find((runner) => runner.repository === repository);
  if (existing) {
    await command('updateRunner', {
      runnerId: existing.id,
      revision: existing.revision,
      name: existing.name,
      maxConcurrent: existing.maxConcurrent,
      enabled: existing.enabled,
      tags: existing.tags,
      projectIds: [...existing.projectIds, projectId],
      accessMode: existing.accessMode,
      draining: existing.draining,
    });
    return existing.id;
  }
  const local = state.environments.find((value) => value.kind === 'local' && value.enabled);
  const created = await command('registerRunner', {
    ...(local ? { environmentId: local.id } : { kind: 'local' as const }),
    name: repository.split(/[\\/]/).filter(Boolean).at(-1) ?? 'This computer',
    repository,
    projectIds: [projectId],
  });
  return created.result.id;
}

/**
 * New project, as in Linear: a name, an optional summary, the repository agents work in,
 * and whether to start empty or import an existing board. Everything else waits in Settings.
 */
export function NewProjectDialog({
  state,
  onCreated,
  onClose,
}: {
  state: RuntimeState;
  onCreated: (project: Project, start: NewProjectStart) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [start, setStart] = useState<NewProjectStart>('empty');
  const organizationId = state.activeContext?.organizationId;
  const runners = state.runners.filter(
    (runner) => !runner.organizationId || runner.organizationId === organizationId,
  );
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="new-project-dialog"
      aria-labelledby="new-project-title"
      onClose={onClose}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const data = new FormData(event.currentTarget);
          const repository = String(data.get('repository') ?? '').trim();
          setSaving(true);
          setError('');
          try {
            const created = await command('saveProject', {
              name: String(data.get('name') ?? '').trim(),
              description: String(data.get('description') ?? '').trim(),
              ...(organizationId ? { organizationId } : {}),
            });
            let project = created.result;
            if (repository) {
              const runnerId = await runnerFor(state, runners, project.id, repository);
              const placed = await command('setPlacement', {
                projectId: project.id,
                revision: project.revision,
                placement: { mode: 'pinned', runnerId },
              });
              project = placed.result as Project;
            }
            onCreated(project, start);
            dialog.current?.close();
          } catch (caught) {
            setError(errorMessage(caught));
          } finally {
            setSaving(false);
          }
        }}
      >
        <header>
          <h2 id="new-project-title">New project</h2>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="new-project-body">
          <input
            className="new-project-name"
            name="name"
            aria-label="Project name"
            placeholder="Project name"
            maxLength={100}
            required
            autoFocus
          />
          <textarea
            className="new-project-summary"
            name="description"
            aria-label="Summary"
            placeholder="Add a short summary…"
            rows={2}
          />
          <label className="new-project-field">
            <span>Code folder</span>
            <input
              name="repository"
              list="new-project-repositories"
              placeholder="/home/you/code/project (optional)"
              spellCheck={false}
            />
            <datalist id="new-project-repositories">
              {[...new Set(runners.map((runner) => runner.repository))].map((path) => (
                <option key={path} value={path} />
              ))}
            </datalist>
            <small>Agents work on a copy of this folder, never the folder itself.</small>
          </label>
          <fieldset className="new-project-start">
            <legend>Start with</legend>
            <label>
              <input
                type="radio"
                name="start"
                checked={start === 'empty'}
                onChange={() => setStart('empty')}
              />
              <span>
                <strong>An empty board</strong>
                Backlog, Ready, In progress, In review, Done
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="start"
                checked={start === 'import'}
                onChange={() => setStart('import')}
              />
              <span>
                <strong>An existing board</strong>
                Bring in tickets from ClickUp, Linear or GitHub Issues
              </span>
            </label>
          </fieldset>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={saving}>
            {saving ? 'Creating…' : 'Create project'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
