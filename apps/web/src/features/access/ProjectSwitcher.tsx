import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { ContextRef, RuntimeState } from '../../shared/api/runtime';
import { projectContexts } from './project-contexts';
import './project-switcher.css';

export function ProjectSwitcher({
  state,
  projectId,
  selectContext,
  runtimeAvailable = true,
}: {
  state: RuntimeState;
  projectId?: string;
  selectContext: (context: ContextRef) => void;
  runtimeAvailable?: boolean;
}) {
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
  const choices = projectContexts(state);
  function choose(context: ContextRef) {
    selectContext(context);
    setOpen(false);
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
                No projects yet.
              </span>
            )}
          </div>
        </div>
      )}
    </details>
  );
}
