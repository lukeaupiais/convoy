import { useState } from 'react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { isEpic, openSprints } from '../board';
import { parentChoices } from '../../shared/lib/ticket-tree';

const patch = (ticket: Ticket, value: Record<string, unknown>) =>
  command('updateTicket', { taskId: ticket.id, revision: ticket.revision, patch: value });

/** One planning change at a time, with its error under the field. */
function usePlanning(ticket: Ticket) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(value: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      await patch(ticket, value);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  const message = error && (
    <p role="alert" className="ticket-property-error">
      {error}
    </p>
  );
  return { busy, save, message };
}

/**
 * Jira's planning fields, each shown only once it means something: Sprint when the project has
 * sprints, Parent (an epic or any other ticket, for sub-tasks), and the dates the Timeline draws.
 */
export function TicketPlanningFields({
  state,
  ticket,
  runtimeAvailable,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
}) {
  const sprints = openSprints(state, ticket.projectId);
  const current = (state.sprints ?? []).find((s) => s.id === ticket.sprintId);
  const parents = parentChoices(state.tickets, ticket);
  const sprint = usePlanning(ticket);
  const parent = usePlanning(ticket);
  const dates = usePlanning(ticket);
  const disabled = !runtimeAvailable;
  return (
    <>
      {(sprints.length > 0 || current) && !isEpic(ticket) && (
        <div>
          <dt>Sprint</dt>
          <dd>
            <Select
              aria-label="Sprint"
              className="ticket-property-picker"
              value={ticket.sprintId ?? ''}
              disabled={disabled || sprint.busy || current?.state === 'closed'}
              onChange={(e) => void sprint.save({ sprintId: e.target.value || null })}
            >
              <option value="">Backlog</option>
              {current?.state === 'closed' && <option value={current.id}>{current.name}</option>}
              {sprints.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            {sprint.message}
          </dd>
        </div>
      )}
      {parents.length > 0 && (
        <div>
          <dt>Parent</dt>
          <dd>
            <Select
              aria-label="Parent"
              className="ticket-property-picker"
              value={ticket.parentId ? String(ticket.parentId) : ''}
              disabled={disabled || parent.busy}
              onChange={(e) =>
                void parent.save({ parentId: e.target.value ? Number(e.target.value) : null })
              }
            >
              <option value="">None</option>
              {parents.map((t) => (
                <option key={t.id} value={String(t.id)}>
                  {isEpic(t) ? t.title : `CVY-${t.id} ${t.title}`}
                </option>
              ))}
            </Select>
            {parent.message}
          </dd>
        </div>
      )}
      {(['startDate', 'dueDate'] as const).map((field) => (
        <div key={field}>
          <dt>{field === 'startDate' ? 'Start date' : 'Due date'}</dt>
          <dd>
            <input
              type="date"
              aria-label={field === 'startDate' ? 'Start date' : 'Due date'}
              className="ticket-property-input ticket-property-date"
              value={ticket[field] ?? ''}
              data-empty={!ticket[field]}
              disabled={disabled || dates.busy}
              onChange={(e) => void dates.save({ [field]: e.target.value || null })}
            />
            {field === 'dueDate' && dates.message}
          </dd>
        </div>
      ))}
    </>
  );
}
