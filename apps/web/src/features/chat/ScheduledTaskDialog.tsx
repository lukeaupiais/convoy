import { useEffect, useRef, useState } from 'react';
import { Select } from '../../shared/ui/Select';
import { command, type RuntimeState } from '../../shared/api/runtime';
import type { ScheduledTask, TaskSchedule } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { defaultModel, modelChoices } from '../../shared/lib/models';
import { days } from './ScheduledTasks';
import './scheduled-task-dialog.css';

/** New or edit a scheduled task; times are in this browser's time zone. */
export function ScheduledTaskDialog({
  state,
  projectId,
  task,
  close,
}: {
  state: RuntimeState;
  projectId: string;
  task?: ScheduledTask;
  close: (saved?: ScheduledTask) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({
    name: task?.name ?? '',
    prompt: task?.prompt ?? '',
    model: defaultModel(state, task?.model),
    repeat: task?.schedule.repeat ?? 'weekdays',
    time: task?.schedule.time ?? '08:00',
    day: task?.schedule.day ?? 1,
  });
  const set = (patch: Partial<typeof draft>) => setDraft((value) => ({ ...value, ...patch }));
  const project = state.projects.find((p) => p.id === (task?.projectId ?? projectId));
  async function save() {
    setBusy(true);
    setError('');
    try {
      const response = await command('saveScheduledTask', {
        projectId: task?.projectId ?? projectId,
        ...(task ? { revision: task.revision } : {}),
        task: {
          ...(task ? { id: task.id } : {}),
          name: draft.name,
          prompt: draft.prompt,
          model: draft.model,
          enabled: task?.enabled ?? true,
          schedule: {
            repeat: draft.repeat,
            time: draft.time,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...(draft.repeat === 'weekly' ? { day: draft.day } : {}),
          },
        },
      });
      close(response.result);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="scheduled-task-dialog"
      aria-label={task ? 'Edit scheduled task' : 'New scheduled task'}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <h2>{task ? 'Edit scheduled task' : 'New scheduled task'}</h2>
        <label>
          Name
          <input
            autoFocus
            required
            maxLength={120}
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <label>
          What should the agent do?
          <textarea
            required
            rows={5}
            value={draft.prompt}
            onChange={(e) => set({ prompt: e.target.value })}
          />
        </label>
        <div className="scheduled-task-fields">
          <label>
            Repeat
            <Select
              value={draft.repeat}
              onChange={(e) => set({ repeat: e.target.value as TaskSchedule['repeat'] })}
            >
              <option value="hourly">Every hour</option>
              <option value="daily">Every day</option>
              <option value="weekdays">Weekdays</option>
              <option value="weekly">Every week</option>
            </Select>
          </label>
          {draft.repeat === 'weekly' && (
            <label>
              On
              <Select value={draft.day} onChange={(e) => set({ day: Number(e.target.value) })}>
                {days.map((day, index) => (
                  <option key={day} value={index}>
                    {day}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label>
            At
            <input
              type="time"
              required
              value={draft.time}
              onChange={(e) => set({ time: e.target.value })}
            />
          </label>
          <label>
            Model
            <Select value={draft.model} onChange={(e) => set({ model: e.target.value })}>
              {modelChoices(state).map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <p className="scheduled-task-note">
          Runs in {project?.name ?? 'this project'} as you, with the project’s agent settings. A run
          missed while Convoy was off runs once when it’s back.
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="scheduled-task-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => close()}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !draft.model}>
            {task ? 'Save' : 'Create'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
