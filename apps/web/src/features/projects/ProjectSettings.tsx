import { useState } from 'react';
import { command } from '../../shared/api/runtime';
import type { Project, RuntimeState, RuntimeDefinitionInput } from '../../shared/api/runtime';
import { PlacementEditor } from './PlacementEditor';
import { AgentAccessSettings } from './AgentAccessSettings';
import { ProjectFilesSettings } from './ProjectFilesSettings';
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
  onChangeCode,
}: {
  state: RuntimeState;
  project: Project;
  /** General is the project itself; Agents is how its agents behave and where they run. */
  section: 'general' | 'agents';
  onManageAgents?: () => void;
  /** Opens where agents run, which is where a project's code folder is chosen. */
  onChangeCode?: () => void;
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
      <div className="project-agents">
        <h1 className="sr-only">Project agents</h1>
        <ProjectAgentProfile state={state} projectId={project.id} onManage={onManageAgents} />
        <InstructionSettings
          key={`${project.id}-instructions`}
          state={state}
          projectId={project.id}
        />
        <h2>What agents can do</h2>
        <AgentAccessSettings key={project.id} project={project} />
        <h2>What agents remember</h2>
        <div className="settings-rows">
          <div className="settings-row">
            <span>Memory</span>
            <span className="agent-access-upto">
              Agents keep what they learn in short documents.{' '}
              <a href="#/settings/memory">Open memory</a>
            </span>
          </div>
        </div>
        <h2>Files agents get</h2>
        <ProjectFilesSettings key={`${project.id}-files`} project={project} />
        <h2>Where agents run</h2>
        <PlacementEditor key={project.id} state={state} target={project} />
      </div>
    );
  /** Each field saves as it is left, as in Linear: no Save button to forget. */
  async function saveField(
    change: Partial<Pick<Project, 'name' | 'description'>> & {
      runtime?: Project['runtime'] | null;
    },
  ) {
    const next = { name: project.name, description: project.description, ...change };
    if (!next.name.trim()) {
      setError('A project needs a name.');
      return;
    }
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const response = await command('saveProject', {
        id: project.id,
        revision,
        name: next.name.trim(),
        description: next.description,
        ...('runtime' in change ? { runtime: change.runtime ?? null } : {}),
      });
      setRevision(response.result.revision);
      setMessage('Saved.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }
  const runner =
    project.placement.mode === 'pinned'
      ? state.runners.find((value) => value.id === project.placement.runnerId)
      : undefined;
  const runnerEnvironment = state.environments.find((value) => value.id === runner?.environmentId);
  return (
    <div>
      <h1 className="sr-only">Project settings</h1>
      <div className="settings-rows">
        <label className="settings-row">
          <span>Name</span>
          <input
            defaultValue={project.name}
            maxLength={100}
            required
            onBlur={(event) => {
              if (event.target.value.trim() !== project.name)
                void saveField({ name: event.target.value });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </label>
        <label className="settings-row">
          <span>Summary</span>
          <textarea
            defaultValue={project.description}
            placeholder="What this project is for"
            rows={3}
            onBlur={(event) => {
              if (event.target.value !== project.description)
                void saveField({ description: event.target.value });
            }}
          />
        </label>
        <div className="settings-row">
          <span>Code folder</span>
          <div className="settings-row-value">
            {runner ? (
              <span>
                <code>{runner.repository}</code>
                <small>
                  {runnerEnvironment?.name ?? runner.name}
                  {runner.online ? '' : ' · offline'}
                </small>
              </span>
            ) : (
              <span className="settings-row-empty">
                {project.placement.mode === 'pool' ? 'Any runner in a pool' : 'None yet'}
              </span>
            )}
            {onChangeCode && (
              <button type="button" className="secondary" onClick={onChangeCode}>
                Change
              </button>
            )}
          </div>
        </div>
        <label className="settings-row">
          <span>Check environment</span>
          <Select
            defaultValue={project.runtime ? `${project.runtime.id}@${project.runtime.version}` : ''}
            onChange={(event) => {
              const d = state.runtimeDefinitions?.find(
                (d) => d.projectId === project.id && `${d.id}@${d.version}` === event.target.value,
              );
              void saveField({
                runtime: d ? { id: d.id, version: d.version, required: false } : null,
              });
            }}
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
      </div>
      <p className="settings-rows-status" aria-live="polite">
        {saving ? 'Saving…' : error ? <span role="alert">{error}</span> : message}
      </p>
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
