import { useState } from 'react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { isEpic, openSprints } from '../board';
import { parentChoices } from '../../shared/lib/ticket-tree';
import { projectWorkTypes, workTypeOf } from '../../shared/lib/work-types';
import { WorkTypeIcon } from '../../shared/ui/WorkTypeIcon';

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
 * Jira's planning fields: the work type, then each other field only once it means something: Sprint when the project has
 * sprints, Parent (an epic or any other ticket, for sub-tasks), and the dates the Timeline draws.
 */
type PlanningField = 'type' | 'sprint' | 'parent' | 'startDate' | 'dueDate';

export function TicketPlanningFields({
  state,
  ticket,
  runtimeAvailable,
  fields,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
  /** Which of the fields to show here; the sidebar splits them between Details and More fields. */
  fields: PlanningField[];
}) {
  const sprints = openSprints(state, ticket.projectId);
  const current = (state.sprints ?? []).find((s) => s.id === ticket.sprintId);
  const parents = parentChoices(state, ticket);
  const types = projectWorkTypes(state, ticket.projectId);
  const type = workTypeOf(state, ticket);
  const typeChange = usePlanning(ticket);
  const sprint = usePlanning(ticket);
  const parent = usePlanning(ticket);
  const dates = usePlanning(ticket);
  const disabled = !runtimeAvailable;
  const shows = (field: PlanningField) => fields.includes(field);
  return (
    <>
      {shows('type') && (
        <div>
          <dt>Type</dt>
          <dd className="ticket-type-field">
            <WorkTypeIcon type={type} />
            <Select
              aria-label="Type"
              className="ticket-property-picker"
              value={type.id}
              disabled={disabled || typeChange.busy}
              onChange={(e) => void typeChange.save({ workType: e.target.value })}
            >
              {!types.some((t) => t.id === type.id) && <option value={type.id}>{type.name}</option>}
              {types.map((t) => (
                <option
                  key={t.id}
                  value={t.id}
                  disabled={t.topLevel && ticket.parentId !== undefined}
                >
                  {t.name}
                </option>
              ))}
            </Select>
            {typeChange.message}
          </dd>
        </div>
      )}
      {shows('sprint') && (sprints.length > 0 || current) && !isEpic(ticket) && (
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
      {shows('parent') && parents.length > 0 && (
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
      {(['startDate', 'dueDate'] as const).filter(shows).map((field) => (
        <div key={field}>
          <dt>{field === 'startDate' ? 'Start date' : 'Due date'}</dt>
          <dd className="ticket-date-field" data-empty={!ticket[field]}>
            <input
              type="date"
              aria-label={field === 'startDate' ? 'Start date' : 'Due date'}
              className="ticket-property-input ticket-property-date"
              value={ticket[field] ?? ''}
              data-empty={!ticket[field]}
              disabled={disabled || dates.busy}
              onChange={(e) => void dates.save({ [field]: e.target.value || null })}
            />
            {dates.message}
          </dd>
        </div>
      ))}
    </>
  );
}
