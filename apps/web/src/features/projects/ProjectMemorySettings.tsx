import { useState } from 'react';
import { X } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { Project } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import './agent-access-settings.css';

/** Lasting facts the project's agents remember across chats; agents add them, people prune them. */
export function ProjectMemorySettings({ project }: { project: Project }) {
  // What the last change returned, until the project itself arrives newer.
  const [saved, setSaved] = useState<{ from: Project['memory']; memory: Project['memory'] }>();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const memory = (saved && saved.from === project.memory ? saved.memory : project.memory) ?? [];

  async function run(
    action: 'addProjectMemory' | 'removeProjectMemory',
    input: { text: string } | { id: string },
  ) {
    setError('');
    try {
      const { result } = await command(action, { projectId: project.id, ...input } as never);
      setSaved({ from: project.memory, memory: (result as Project).memory ?? [] });
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    }
  }

  return (
    <div className="agent-access">
      {memory.length ? (
        <ul className="agent-access-sites project-memory">
          {memory.map((item) => (
            <li key={item.id}>
              <span>{item.text}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={`Forget ${item.text}`}
                title="Forget"
                onClick={() => void run('removeProjectMemory', { id: item.id })}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing yet. Agents save what they learn here.</p>
      )}
      <form
        className="agent-access-add"
        onSubmit={(event) => {
          event.preventDefault();
          void run('addProjectMemory', { text }).then((done) => done && setText(''));
        }}
      >
        <input
          aria-label="Something to remember"
          placeholder="Something agents should know"
          maxLength={500}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="secondary" disabled={!text.trim()}>
          Add
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
