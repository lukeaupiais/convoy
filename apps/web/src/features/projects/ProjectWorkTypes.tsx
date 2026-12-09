import { useEffect, useState } from 'react';
import { command } from '../../shared/api/runtime';
import type { Project, RuntimeState, WorkType } from '../../shared/api/runtime';
import { Menu } from '../../shared/ui/Menu';
import { WorkTypeIcon } from '../../shared/ui/WorkTypeIcon';
import { projectWorkTypes, workTypeColors, workTypeIcons } from '../../shared/lib/work-types';
import { errorMessage } from '../../shared/lib/error';
import './project-work-types.css';

const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/-/g, ' ');
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40) || 'type';

/** A new type takes its ID from its name, kept apart from the IDs already in use. */
function newId(name: string, types: WorkType[]) {
  const ids = new Set(types.map((t) => t.id));
  let id = slug(name);
  for (let n = 2; ids.has(id); n++) id = `${slug(name)}-${n}`;
  return id;
}

/**
 * The kinds of work this project's tickets can be, as in Jira's issue types, listed like Linear's
 * labels: one quiet row per type, every change saved as it is made. Connected boards map their own
 * types onto these, so one board can hold Linear issues, ClickUp tasks and Convoy tickets.
 */
export function ProjectWorkTypes({ state, project }: { state: RuntimeState; project: Project }) {
  const saved = projectWorkTypes(state, project.id);
  // Shown at once while a save is on its way; the daemon's list wins when it arrives.
  const [pending, setPending] = useState<WorkType[] | null>(null);
  const types = pending ?? saved;
  useEffect(() => setPending(null), [saved]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const counts = new Map<string, number>();
  for (const t of state.tickets)
    if (t.projectId === project.id)
      counts.set(t.workType ?? 'task', (counts.get(t.workType ?? 'task') ?? 0) + 1);

  async function save(next: WorkType[]) {
    setPending(next);
    setError('');
    try {
      await command('saveWorkTypes', { projectId: project.id, workTypes: next });
    } catch (caught) {
      setError(errorMessage(caught));
      setPending(null);
    }
  }
  const update = (index: number, value: Partial<WorkType>) =>
    save(types.map((t, i) => (i === index ? { ...t, ...value } : t)));
  const move = (index: number, by: number) => {
    const next = [...types];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    save(next);
  };
  function add(name: string) {
    setAdding(false);
    if (name) save([...types, { id: newId(name, types), name, icon: 'circle', color: 'grey' }]);
  }

  return (
    <div className="project-work-types">
      <h1 className="sr-only">Work types</h1>
      <h2>
        Work types
        <button type="button" className="settings-link" onClick={() => setAdding(true)}>
          New type
        </button>
      </h2>
      <p className="settings-hint">
        The kinds of work tickets in this project can be. Top-level types, like Epic, group other
        tickets and never sit under one.
      </p>
      <ul className="work-type-rows">
        {types.map((type, index) => {
          const used = counts.get(type.id) ?? 0;
          const name = type.name || 'New type';
          return (
            <li key={type.id} className="work-type-row">
              <Menu
                label={`${name} icon and colour`}
                align="start"
                className="work-type-look"
                trigger={<WorkTypeIcon type={type} size={16} />}
              >
                <div className="work-type-icons">
                  {workTypeIcons.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      aria-label={label(icon)}
                      title={label(icon)}
                      aria-pressed={type.icon === icon}
                      onClick={() => update(index, { icon })}
                    >
                      <WorkTypeIcon type={{ name: label(icon), icon, color: type.color }} />
                    </button>
                  ))}
                </div>
                <div className="work-type-colors">
                  {workTypeColors.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={label(color)}
                      title={label(color)}
                      aria-pressed={type.color === color}
                      onClick={() => update(index, { color })}
                    >
                      <span className={`work-type-swatch work-type-${color}`} />
                    </button>
                  ))}
                </div>
              </Menu>
              <NameInput
                key={type.name}
                name={type.name}
                label={`${name} name`}
                onCommit={(value) => value !== type.name && update(index, { name: value })}
              />
              {type.topLevel && <span className="work-type-tag">Top level</span>}
              <span className="work-type-count">
                {used ? `${used} ticket${used === 1 ? '' : 's'}` : ''}
              </span>
              <Menu label={`${name} actions`} className="work-type-menu">
                <button type="button" disabled={index === 0} onClick={() => move(index, -1)}>
                  Move up
                </button>
                <button
                  type="button"
                  disabled={index === types.length - 1}
                  onClick={() => move(index, 1)}
                >
                  Move down
                </button>
                <button
                  type="button"
                  onClick={() => update(index, { topLevel: type.topLevel ? undefined : true })}
                >
                  {type.topLevel ? 'Not top level' : 'Make top level'}
                </button>
                <button
                  type="button"
                  title={used ? 'Tickets use this type. Change their type first.' : undefined}
                  disabled={used > 0 || types.length === 1}
                  onClick={() => save(types.filter((_, i) => i !== index))}
                >
                  Delete
                </button>
              </Menu>
            </li>
          );
        })}
        {adding && (
          <li className="work-type-row">
            <span className="work-type-look">
              <WorkTypeIcon type={{ name: 'New type', icon: 'circle', color: 'grey' }} size={16} />
            </span>
            <NameInput name="" label="New type name" autoFocus onCommit={add} />
          </li>
        )}
      </ul>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** A name edited in place: saved on Enter or when focus leaves, put back on Escape or when empty. */
function NameInput({
  name,
  label,
  autoFocus,
  onCommit,
}: {
  name: string;
  label: string;
  autoFocus?: boolean;
  onCommit: (value: string) => void;
}) {
  const [value, setValue] = useState(name);
  return (
    <input
      className="work-type-name"
      aria-label={label}
      value={value}
      maxLength={40}
      placeholder="Name"
      autoFocus={autoFocus}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        const trimmed = value.trim();
        if (trimmed) onCommit(trimmed);
        else {
          setValue(name);
          if (!name) onCommit('');
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setValue(name);
          if (!name) onCommit('');
          else requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}
