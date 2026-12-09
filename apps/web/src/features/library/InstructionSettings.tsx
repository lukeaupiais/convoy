import { useEffect, useRef, useState } from 'react';
import { command, type RuntimeState, type RuntimeCommandInputMap } from '../../shared/api/runtime';
import './capabilities.css';
import { Select } from '../../shared/ui/Select';
import { errorMessage } from '../../shared/lib/error';
import { instructionScopeLabel } from '../../shared/lib/instruction-scope';
function InstructionPublisher({
  state,
  working,
  publish,
  onError,
}: {
  state: RuntimeState;
  working: boolean;
  publish: (input: RuntimeCommandInputMap['publishInstruction']) => void;
  onError: (text: string) => void;
}) {
  const [scope, setScope] =
    useState<RuntimeCommandInputMap['publishInstruction']['scope']>('project');
  const [name, setName] = useState('AGENTS.md');
  const [target, setTarget] = useState('');
  const [content, setContent] = useState('');
  const targetHelp = {
    organization: 'Leave empty for this organization',
    user: 'Leave empty for yourself',
    project: 'This project',
    skill: 'Skills load it by name',
    environment: '',
    task: 'Ticket number',
  }[scope];
  return (
    <>
      <form
        className="runtime-form"
        onSubmit={(event) => {
          event.preventDefault();
          publish({ name, scope, target, content });
        }}
      >
        <label>
          Name
          <input
            name="name"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          Scope
          <Select
            name="scope"
            value={scope}
            onChange={(event) => {
              setScope(event.target.value as typeof scope);
              setTarget('');
            }}
          >
            {Object.entries(instructionScopeLabel).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        {scope === 'environment' ? (
          <label>
            Applies to
            {!state.environments.length && <small>Add an environment in Settings first</small>}
            <Select
              name="target"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            >
              <option value="">Choose an environment</option>
              {state.environments.map((environment) => (
                <option key={environment.id} value={environment.id}>
                  {environment.name}
                </option>
              ))}
            </Select>
          </label>
        ) : (
          <label>
            Applies to <small>{targetHelp}</small>
            <input
              name="target"
              value={target}
              disabled={scope === 'project' || scope === 'skill'}
              onChange={(event) => setTarget(event.target.value)}
            />
          </label>
        )}
        <label className="wide">
          Content
          <textarea
            name="content"
            required
            rows={10}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            aria-label="Instruction content"
          />
        </label>
        <label>
          Import file
          <input
            type="file"
            accept=".md,text/markdown,text/plain"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > 20000) {
                onError('Instruction files must be 20 KB or smaller.');
                return;
              }
              void file.text().then((value) => {
                setName(file.name);
                setContent(value);
              });
            }}
          />
        </label>
        <button className="primary" disabled={working || (scope === 'environment' && !target)}>
          {working ? 'Publishing…' : 'Publish version'}
        </button>
      </form>
    </>
  );
}

export function InstructionSettings({
  state,
  projectId,
}: {
  state: RuntimeState;
  projectId: string;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  // Opening moves focus into the form; closing it brings focus back to New instruction.
  useEffect(() => {
    if (open) {
      opened.current = true;
      editor.current
        ?.querySelector<HTMLElement>('input, textarea, button:not(.secondary)')
        ?.focus();
    } else if (opened.current) {
      opener.current?.focus();
    }
  }, [open]);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [otherScopes, setOtherScopes] = useState(false);
  async function publish(input: RuntimeCommandInputMap['publishInstruction']) {
    setWorking(true);
    setMessage('');
    setError('');
    try {
      await command('publishInstruction', { ...input, projectId });
      setMessage('Instructions saved.');
      setOpen(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(false);
    }
  }
  const items = state.instructions.filter((item) =>
    otherScopes ? item.scope !== 'project' : item.scope === 'project' && item.target === projectId,
  );
  return (
    <section className="capability-library instruction-settings" aria-label="Instructions">
      <h2>
        {otherScopes ? 'Shared instructions' : 'Instructions'}
        <span className="settings-heading-actions">
          <button
            type="button"
            className="settings-link"
            onClick={() => setOtherScopes((value) => !value)}
          >
            {otherScopes ? 'Project instructions' : 'Shared instructions'}
          </button>
          <button
            ref={opener}
            type="button"
            className="settings-link is-quiet"
            onClick={() => setOpen(true)}
          >
            New instruction
          </button>
        </span>
      </h2>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <div hidden={open} className="settings-rows instruction-rows">
        {!items.length && (
          <p className="settings-row-empty">
            No {otherScopes ? 'shared' : 'project'} instructions yet.
          </p>
        )}
        {[...items].reverse().map((item) => (
          <details key={item.id}>
            <summary>
              <strong>{item.name}</strong>
              <span className="library-description">
                {instructionScopeLabel[item.scope]}
                {item.scope === 'task'
                  ? ` #${item.target}`
                  : item.scope === 'environment'
                    ? ` · ${state.environments.find((e) => e.id === item.target)?.name ?? 'Unavailable environment'}`
                    : item.scope === 'project'
                      ? ''
                      : item.target
                        ? ` · ${item.target}`
                        : ''}
              </span>
            </summary>
            <small>Version {item.version}</small>
            <pre>{item.content}</pre>
          </details>
        ))}
      </div>
      <div ref={editor} className="capability-editor" hidden={!open}>
        <header className="library-editor-heading">
          <strong>New instruction</strong>
          <button type="button" className="secondary" onClick={() => setOpen(false)}>
            Close
          </button>
        </header>
        <InstructionPublisher
          state={state}
          working={working}
          publish={(input) => void publish(input)}
          onError={setError}
        />
      </div>
    </section>
  );
}
