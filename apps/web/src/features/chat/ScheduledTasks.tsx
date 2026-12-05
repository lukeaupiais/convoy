import { useState } from 'react';
import { Menu } from '../../shared/ui/Menu';
import { RunWord } from '../../shared/ui/RunWord';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { command, type RuntimeState } from '../../shared/api/runtime';
import type { ScheduledTask, TaskSchedule } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { modelChoices } from '../../shared/lib/models';
import { sessionRunWord } from '../../shared/lib/run-state';
import './scheduled-tasks.css';

export const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Weekdays at 08:00", in the words the task was set up with. */
export function scheduleLabel(schedule: TaskSchedule) {
  if (schedule.repeat === 'hourly') return `Every hour at :${schedule.time.slice(3)}`;
  const when = {
    daily: 'Every day',
    weekdays: 'Weekdays',
    weekly: `${days[schedule.day ?? 1]}s`,
  }[schedule.repeat];
  return `${when} at ${schedule.time}`;
}

const shortTime = (at: string) =>
  new Date(at).toLocaleString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** The Scheduled list: New, then each task with its schedule and when it runs next. */
export function ScheduledTaskList({
  tasks,
  selectedId,
  open,
  create,
}: {
  tasks: ScheduledTask[];
  selectedId?: string;
  open: (id: string) => void;
  create?: () => void;
}) {
  return (
    <>
      {create && (
        <button type="button" className="scheduled-task-new" onClick={create}>
          + New scheduled task
        </button>
      )}
      <div className="conversation-items">
        {tasks.map((task) => (
          <button
            key={task.id}
            type="button"
            className={`scheduled-task-row${task.id === selectedId ? ' selected' : ''}${task.enabled ? '' : ' is-off'}`}
            aria-pressed={task.id === selectedId}
            onClick={() => open(task.id)}
          >
            <strong>{task.name}</strong>
            <small>
              {scheduleLabel(task.schedule)} ·{' '}
              {task.enabled && task.nextRunAt ? `Next ${shortTime(task.nextRunAt)}` : 'Off'}
            </small>
          </button>
        ))}
        {!tasks.length && (
          <p className="conversation-no-results">
            Run an agent on a schedule, like a daily triage of new errors.
          </p>
        )}
      </div>
    </>
  );
}

/** A scheduled task's prompt, controls and run history; each run opens its chat. */
export function ScheduledTaskView({
  state,
  task,
  edit,
  openChat,
  removed,
}: {
  state: RuntimeState;
  task: ScheduledTask;
  edit?: () => void;
  openChat: (conversationId: string) => void;
  removed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await run();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  const { id, projectId, name, prompt, model, schedule, enabled, revision } = task;
  const modelName = modelChoices(state).find((choice) => choice.id === model)?.name ?? model;
  const project = state.projects.find((p) => p.id === projectId)?.name;
  return (
    <div className="scheduled-task">
      <header>
        <h1>{name}</h1>
        <button
          type="button"
          role="switch"
          className="scheduled-task-switch"
          aria-checked={enabled}
          disabled={busy}
          onClick={() =>
            void act(() =>
              command('saveScheduledTask', {
                projectId,
                revision,
                task: { id, name, prompt, model, schedule, enabled: !enabled },
              }),
            )
          }
        >
          {enabled ? 'On' : 'Off'}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void act(() => command('runScheduledTask', { projectId, id }))}
        >
          Run now
        </button>
        {edit && (
          <button type="button" className="secondary" onClick={edit}>
            Edit
          </button>
        )}
        <Menu label="Task options">
          <button
            type="button"
            role="menuitem"
            onClick={() =>
              void act(async () => {
                if (
                  !(await confirmAction(`Delete “${name}”? Its chats stay.`, {
                    confirmLabel: 'Delete',
                  }))
                )
                  return;
                await command('deleteScheduledTask', { projectId, id });
                removed();
              })
            }
          >
            Delete
          </button>
        </Menu>
      </header>
      <p className="scheduled-task-meta">
        {[
          scheduleLabel(schedule),
          project,
          modelName,
          enabled && task.nextRunAt ? `Next run ${shortTime(task.nextRunAt)}` : 'Off',
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="scheduled-task-prompt">{prompt}</div>
      <h2>Runs</h2>
      {task.runs.length ? (
        <table className="scheduled-task-runs">
          <tbody>
            {task.runs.map((run) => {
              const session = state.sessions.find((s) => s.id === run.sessionId);
              return (
                <tr key={run.id}>
                  <td>{shortTime(run.at)}</td>
                  <td>
                    <RunWord
                      word={run.error ? 'Failed' : session ? sessionRunWord(session) : 'Queued'}
                    />
                  </td>
                  <td className="scheduled-task-summary">
                    {run.error ??
                      run.summary ??
                      (run.trigger === 'manual' ? 'Started with Run now' : '')}
                  </td>
                  <td>
                    {run.conversationId && (
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => openChat(run.conversationId!)}
                      >
                        Open chat
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="scheduled-task-empty">No runs yet. Run now to try it.</p>
      )}
    </div>
  );
}
