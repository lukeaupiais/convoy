import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';
import type { ContextRef, RuntimeState } from '../../shared/api/runtime';
import { projectContexts } from './project-contexts';
import './project-switcher.css';

export function ProjectSwitcher({
  state,
  projectId,
  selectContext,
  createProject,
  manageProject,
  runtimeAvailable = true,
}: {
  state: RuntimeState;
  projectId?: string;
  selectContext: (context: ContextRef) => void;
  createProject: () => void;
  manageProject: () => void;
  runtimeAvailable?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      // Closing hides whatever had focus inside, so hand it back to the toggle.
      if (menu.current?.contains(document.activeElement))
        menu.current.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const project = state.projects.find((value) => value.id === projectId);
  const choices = projectContexts(state).filter((choice) =>
    choice.project.name.toLowerCase().includes(query.toLowerCase()),
  );
  function choose(context: ContextRef) {
    selectContext(context);
    setOpen(false);
    setQuery('');
  }

  return (
    <details
      ref={menu}
      className="project-switcher"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary aria-label={project ? `Project: ${project.name}` : 'Choose project'}>
        {project?.name ?? 'Choose project'} <ChevronDown size={14} />
      </summary>
      {open && (
        <div className="project-switcher-menu">
          <input
            autoFocus
            aria-label="Search projects"
            placeholder="Search projects…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Enter picks the first match, so typing a name and pressing Enter switches.
              if (event.key !== 'Enter' || !choices[0] || !runtimeAvailable) return;
              event.preventDefault();
              choose(choices[0].context);
            }}
          />
          <div className="project-switcher-options">
            {choices.map(({ context, project: choice }) => (
              <button
                key={`${context.organizationId}:${choice.id}`}
                type="button"
                disabled={!runtimeAvailable}
                aria-current={choice.id === projectId ? 'true' : undefined}
                onClick={() => choose(context)}
              >
                {choice.name}
                {choice.id === projectId && <Check size={14} />}
              </button>
            ))}
            {!choices.length && (
              <span className="project-switcher-empty" role="status">
                No projects found.
              </span>
            )}
          </div>
          <div className="project-switcher-actions">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                createProject();
              }}
            >
              <Plus size={14} /> New project
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                manageProject();
              }}
            >
              Project settings
            </button>
          </div>
        </div>
      )}
    </details>
  );
}
