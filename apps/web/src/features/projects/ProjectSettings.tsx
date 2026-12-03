import { useState } from 'react';
import { command } from '../../shared/api/runtime';
import type { Project, RuntimeState, RuntimeDefinitionInput } from '../../shared/api/runtime';
import { PlacementEditor } from './PlacementEditor';
import { ExecutionProfileEditor } from './ExecutionProfileEditor';
import './ticket-fields.css';
import './project-settings.css';
import { Select } from '../../shared/ui/Select';
import { InstructionSettings, ProjectAgentProfile } from '../library';
import { errorMessage } from '../../shared/lib/error';
export function ProjectSettings({
  state,
  project,
  section,
  onManageAgents,
}: {
  state: RuntimeState;
  project: Project;
  /** General is the project itself; Agents is how its agents behave and where they run. */
  section: 'general' | 'agents';
  onManageAgents?: () => void;
}) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [runtimeMessage, setRuntimeMessage] = useState('');
  const [runtimeError, setRuntimeError] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [runtimeDraft, setRuntimeDraft] = useState('');
  const [revision, setRevision] = useState(project.revision);
  if (section === 'agents')
    return (
      <div>
        <h1 className="sr-only">Project agents</h1>
        <ProjectAgentProfile state={state} projectId={project.id} onManage={onManageAgents} />
        <InstructionSettings
          key={`${project.id}-instructions`}
          state={state}
          projectId={project.id}
        />
        <h2>What agents can do</h2>
        <ExecutionProfileEditor key={`${project.id}-profile`} state={state} target={project} />
        <h2>Where agents run</h2>
        <PlacementEditor key={project.id} state={state} target={project} />
      </div>
    );
  return (
    <div>
      <h1 className="sr-only">Project settings</h1>
      <form
        className="runtime-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setSaving(true);
          setMessage('');
          setError('');
          try {
            const response = await command('saveProject', {
              id: project.id,
              revision,
              name: String(f.get('name') ?? ''),
              description: String(f.get('description') ?? ''),
              runtime: (() => {
                const d = state.runtimeDefinitions?.find(
                  (d) => d.projectId === project.id && `${d.id}@${d.version}` === f.get('runtime'),
                );
                return d ? { id: d.id, version: d.version, required: false } : null;
              })(),
            });
            setRevision(response.result.revision);
            setMessage('Project saved.');
          } catch (caught) {
            setError(errorMessage(caught));
          } finally {
            setSaving(false);
          }
        }}
      >
        <label>
          Name
          <input name="name" defaultValue={project.name} required />
        </label>
        <label className="ticket-description-field">
          Description
          <textarea name="description" defaultValue={project.description} />
        </label>
        <label>
          Check environment
          <Select
            name="runtime"
            defaultValue={project.runtime ? `${project.runtime.id}@${project.runtime.version}` : ''}
          >
            <option value="">None</option>
            {(state.runtimeDefinitions ?? [])
              .filter((d) => d.projectId === project.id)
              .map((d) => (
                <option key={`${d.id}@${d.version}`} value={`${d.id}@${d.version}`}>
                  {d.name} · v{d.version}
                </option>
              ))}
          </Select>
        </label>
        <button className="primary wide" disabled={saving}>
          {saving ? 'Saving…' : 'Save project'}
        </button>
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
      <details className="disclosure check-environment-add">
        <summary>Add a check environment</summary>
        <form
          className="runtime-form"
          onSubmit={async (event) => {
            event.preventDefault();
            let definition: RuntimeDefinitionInput;
            try {
              definition = JSON.parse(runtimeDraft);
            } catch (caught) {
              setRuntimeError(`The definition isn’t valid JSON. ${errorMessage(caught)}`);
              return;
            }
            setPublishing(true);
            setRuntimeMessage('');
            setRuntimeError('');
            try {
              const baseVersion = Math.max(
                0,
                ...(state.runtimeDefinitions ?? [])
                  .filter((d) => d.projectId === project.id && d.id === definition.id)
                  .map((d) => d.version),
              );
              await command('publishRuntimeDefinition', {
                projectId: project.id,
                definition,
                baseVersion,
              });
              setRuntimeMessage(
                'Check environment saved. Choose it above to use it for future runs.',
              );
            } catch (caught) {
              setRuntimeError(errorMessage(caught));
            } finally {
              setPublishing(false);
            }
          }}
        >
          <label>
            Definition (JSON)
            <textarea
              value={runtimeDraft}
              onChange={(event) => setRuntimeDraft(event.target.value)}
              required
            />
          </label>
          <button type="submit" className="primary" disabled={publishing}>
            {publishing ? 'Saving…' : 'Save check environment'}
          </button>
          {runtimeMessage && <p role="status">{runtimeMessage}</p>}
          {runtimeError && <p role="alert">{runtimeError}</p>}
        </form>
      </details>
    </div>
  );
}
