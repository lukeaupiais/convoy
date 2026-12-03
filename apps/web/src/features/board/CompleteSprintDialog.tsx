import { useEffect, useRef, useState } from 'react';
import { command, type RuntimeState, type Sprint, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { isDoneStatus, openSprints } from './sprints';

/** Jira's Complete sprint: what got done, and one choice for where open tickets go. */
export function CompleteSprintDialog({
  state,
  sprint,
  tickets,
  onClose,
}: {
  state: RuntimeState;
  sprint: Sprint;
  tickets: Ticket[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const planned = openSprints(state, sprint.projectId).filter((s) => s.state === 'planned');
  const [target, setTarget] = useState(planned[0]?.id ?? 'backlog');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const rows = tickets.filter((t) => t.sprintId === sprint.id);
  const done = rows.filter((t) => isDoneStatus(t.status)).length;
  async function complete() {
    setWorking(true);
    setError('');
    try {
      const moveTo =
        target === 'new'
          ? (await command('saveSprint', { projectId: sprint.projectId })).result.id
          : target === 'backlog'
            ? null
            : target;
      await command('completeSprint', { id: sprint.id, moveTo });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setWorking(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="sprint-dialog"
      aria-label={`Complete ${sprint.name}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void complete();
        }}
      >
        <h2>Complete {sprint.name}</h2>
        <div className="sprint-dialog-stats">
          <span>
            <strong>{done}</strong> done
          </span>
          <span>
            <strong>{rows.length - done}</strong> open
          </span>
        </div>
        {rows.length > done && (
          <label>
            Move open tickets to
            <Select value={target} onChange={(e) => setTarget(e.target.value)}>
              {planned.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              <option value="backlog">Backlog</option>
              <option value="new">New sprint</option>
            </Select>
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={working}>
            Complete sprint
          </button>
        </footer>
      </form>
    </dialog>
  );
}
