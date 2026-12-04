import { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { Project, RuntimeState, WorkType } from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { WorkTypeIcon } from '../../shared/ui/WorkTypeIcon';
import { projectWorkTypes, workTypeColors, workTypeIcons } from '../../shared/lib/work-types';
import { errorMessage } from '../../shared/lib/error';
import './project-secrets.css';
import './project-work-types.css';

const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/-/g, ' ');
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40) || 'type';

/**
 * The kinds of work this project's tickets can be, as in Jira's issue types. Connected boards map
 * their own types onto these, so one board can hold Linear issues, ClickUp tasks and Convoy tickets.
 */
export function ProjectWorkTypes({ state, project }: { state: RuntimeState; project: Project }) {
  const saved = projectWorkTypes(state, project.id);
  const [draft, setDraft] = useState<WorkType[]>(saved);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const counts = new Map<string, number>();
  for (const t of state.tickets)
    if (t.projectId === project.id)
      counts.set(t.workType ?? 'task', (counts.get(t.workType ?? 'task') ?? 0) + 1);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const update = (index: number, value: Partial<WorkType>) =>
    setDraft(draft.map((t, i) => (i === index ? { ...t, ...value } : t)));
  const move = (index: number, by: number) => {
    const next = [...draft];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setDraft(next);
  };
  function add() {
    let id = 'type';
    for (let n = 2; draft.some((t) => t.id === id); n++) id = `type-${n}`;
    setDraft([...draft, { id, name: '', icon: 'circle', color: 'grey' }]);
  }
  async function save() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      // New types take their ID from the name they were given.
      const ids = new Set(saved.map((t) => t.id));
      const workTypes = draft.map((t) => {
        if (ids.has(t.id)) return t;
        let id = slug(t.name);
        for (let n = 2; ids.has(id); n++) id = `${slug(t.name)}-${n}`;
        ids.add(id);
        return { ...t, id };
      });
      await command('saveWorkTypes', { projectId: project.id, workTypes });
      setDraft(workTypes);
      setMessage('Work types saved.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="project-secrets project-work-types">
      <h1 className="sr-only">Work types</h1>
      <div className="project-secrets-head">
        <div>
          <h2>Work types</h2>
          <p>
            The kinds of work tickets in this project can be. Connected boards map their own types
            to these.
            <br />
            Top-level types, like Epic, group other tickets and never sit under one.
          </p>
        </div>
      </div>
      <table className="project-secrets-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Icon</th>
            <th>Colour</th>
            <th>Top level</th>
            <th>Tickets</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {draft.map((type, index) => {
            const used = counts.get(type.id) ?? 0;
            return (
              <tr key={type.id}>
                <td>
                  <span className="work-type-name">
                    <WorkTypeIcon type={type} />
                    <input
                      aria-label="Name"
                      value={type.name}
                      maxLength={40}
                      placeholder="Name"
                      onChange={(e) => update(index, { name: e.target.value })}
                    />
                  </span>
                </td>
                <td>
                  <Select
                    aria-label={`${type.name || 'New type'} icon`}
                    value={type.icon}
                    onChange={(e) => update(index, { icon: e.target.value })}
                  >
                    {workTypeIcons.map((icon) => (
                      <option key={icon} value={icon}>
                        {label(icon)}
                      </option>
                    ))}
                  </Select>
                </td>
                <td>
                  <Select
                    aria-label={`${type.name || 'New type'} colour`}
                    value={type.color}
                    onChange={(e) => update(index, { color: e.target.value })}
                  >
                    {workTypeColors.map((color) => (
                      <option key={color} value={color}>
                        {label(color)}
                      </option>
                    ))}
                  </Select>
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${type.name || 'New type'} is top level`}
                    checked={Boolean(type.topLevel)}
                    onChange={(e) => update(index, { topLevel: e.target.checked || undefined })}
                  />
                </td>
                <td>{used || '–'}</td>
                <td className="work-type-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Move ${type.name} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Move ${type.name} down`}
                    disabled={index === draft.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${type.name}`}
                    title={used ? 'Tickets use this type. Change their type first.' : undefined}
                    disabled={used > 0 || draft.length === 1}
                    onClick={() => setDraft(draft.filter((_, i) => i !== index))}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="work-type-footer">
        <button type="button" className="secondary" onClick={add}>
          Add type
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !changed || draft.some((t) => !t.name.trim())}
          onClick={save}
        >
          {busy ? 'Saving…' : 'Save work types'}
        </button>
        {changed && (
          <button type="button" className="secondary" onClick={() => setDraft(saved)}>
            Discard changes
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
