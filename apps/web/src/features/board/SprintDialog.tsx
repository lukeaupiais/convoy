import { useEffect, useRef, useState } from 'react';
import { command, type Sprint } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

/** Jira's sprint form: name, dates and goal. Starting a sprint confirms them first. */
export function SprintDialog({
  sprint,
  starting,
  onClose,
}: {
  sprint: Sprint;
  starting: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(sprint.name);
  const [goal, setGoal] = useState(sprint.goal);
  const [startDate, setStartDate] = useState(sprint.startDate ?? '');
  const [endDate, setEndDate] = useState(sprint.endDate ?? '');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function submit() {
    setWorking(true);
    setError('');
    try {
      await command('saveSprint', {
        id: sprint.id,
        name,
        goal,
        startDate: startDate || null,
        endDate: endDate || null,
      });
      if (starting) await command('startSprint', { id: sprint.id });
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
      aria-label={starting ? `Start ${sprint.name}` : `Edit ${sprint.name}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{starting ? `Start ${sprint.name}` : `Edit ${sprint.name}`}</h2>
        <label>
          Sprint name
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="sprint-dialog-dates">
          <label>
            Start date
            <input
              type="date"
              required={starting}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>
          <label>
            End date
            <input
              type="date"
              required={starting}
              min={startDate || undefined}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </label>
        </div>
        <label>
          Sprint goal
          <textarea
            rows={3}
            maxLength={300}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={working || !name.trim()}>
            {starting ? 'Start sprint' : 'Save'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
