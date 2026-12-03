import { useState } from 'react';
import { command, type Ticket } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import { columnColor } from '../board';
import type { ticketStatusPlacement } from './ticket-status';

type Placement = NonNullable<ReturnType<typeof ticketStatusPlacement>>;
type Member = { userId: string; displayName: string };

/** One change to a ticket at a time, with its error shown under the field. */
function useChange() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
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
  return { busy, change, message };
}

const patch = (ticket: Ticket, value: Record<string, unknown>) =>
  command('updateTicket', { taskId: ticket.id, revision: ticket.revision, patch: value });

/**
 * The ticket's status, changed in place: on a board it moves the card to the chosen column, in
 * that column's colour; without one it's one of the statuses the ticket can take.
 */
export function TicketStatusField({
  ticket,
  placement,
  choices,
  locked,
  runtimeAvailable,
}: {
  ticket: Ticket;
  placement: ReturnType<typeof ticketStatusPlacement>;
  /** The statuses to offer when the ticket sits on no board. */
  choices: string[];
  /** True when another system owns the status. */
  locked: boolean;
  runtimeAvailable: boolean;
}) {
  const { busy, change, message } = useChange();
  if (locked)
    return <span className="ticket-status">{placement?.column.name ?? ticket.status}</span>;
  if (placement) return <PlacementPicker {...{ ticket, placement, runtimeAvailable }} />;
  return (
    <>
      <Select
        aria-label="Status"
        className="ticket-property-picker"
        value={ticket.status}
        disabled={busy || !runtimeAvailable}
        onChange={(event) => void change(() => patch(ticket, { status: event.target.value }))}
      >
        {choices.map((value) => (
          <option key={value}>{value}</option>
        ))}
      </Select>
      {message}
    </>
  );
}

function PlacementPicker({
  ticket,
  placement,
  runtimeAvailable,
}: {
  ticket: Ticket;
  placement: Placement;
  runtimeAvailable: boolean;
}) {
  const { busy, change, message } = useChange();
  return (
    <>
      <Select
        aria-label="Status"
        className="ticket-property-picker"
        value={placement.column.id}
        disabled={busy || !runtimeAvailable}
        onChange={(event) =>
          void change(() =>
            command('setBoardPlacement', {
              boardId: placement.board.id,
              ticketId: ticket.id,
              revision: ticket.revision,
              placement: { columnId: event.target.value },
            }),
          )
        }
      >
        {placement.board.columns.map((column) => (
          <option key={column.id} value={column.id} data-color={columnColor(column.color)}>
            {column.name}
          </option>
        ))}
      </Select>
      {message}
    </>
  );
}

/** The ticket's priority, changed in place unless another system owns it. */
export function TicketPriorityField({
  ticket,
  runtimeAvailable,
}: {
  ticket: Ticket;
  runtimeAvailable: boolean;
}) {
  const { busy, change, message } = useChange();
  const locked = !!ticket.externalLinks?.some(
    (link) => link.fieldOwnership?.priority === 'external',
  );
  if (locked) return <>{ticket.priority}</>;
  return (
    <>
      <Select
        aria-label="Priority"
        className="ticket-property-picker"
        value={ticket.priority}
        disabled={busy || !runtimeAvailable}
        onChange={(event) => void change(() => patch(ticket, { priority: event.target.value }))}
      >
        {['Low', 'Medium', 'High'].map((value) => (
          <option key={value}>{value}</option>
        ))}
      </Select>
      {message}
    </>
  );
}

/** Who reviews the ticket: a project member or nobody, changed in place. */
export function TicketReviewerField({
  ticket,
  members,
  runtimeAvailable,
}: {
  ticket: Ticket;
  members: Member[];
  runtimeAvailable: boolean;
}) {
  const { busy, change, message } = useChange();
  return (
    <>
      <Select
        aria-label="Reviewer"
        className="ticket-property-picker"
        value={ticket.reviewerId ?? ''}
        disabled={busy || !runtimeAvailable}
        onChange={(event) =>
          void change(() => patch(ticket, { reviewerId: event.target.value || null }))
        }
      >
        <option value="">No reviewer</option>
        {ticket.reviewerId && !members.some((member) => member.userId === ticket.reviewerId) && (
          <option value={ticket.reviewerId}>Unavailable person</option>
        )}
        {members.map((member) => (
          <option key={member.userId} value={member.userId}>
            {member.displayName}
          </option>
        ))}
      </Select>
      {message}
    </>
  );
}

/** The ticket's label as text you click to change: Enter or leaving the field saves it. */
export function TicketLabelField({
  ticket,
  runtimeAvailable,
}: {
  ticket: Ticket;
  runtimeAvailable: boolean;
}) {
  const { busy, change, message } = useChange();
  const [draft, setDraft] = useState<string | null>(null);
  function save() {
    const value = draft?.trim() ?? '';
    setDraft(null);
    if (value !== ticket.label) void change(() => patch(ticket, { label: value }));
  }
  return (
    <>
      {draft === null ? (
        <button
          type="button"
          className="ticket-property-text"
          aria-label={`Label: ${ticket.label || 'None'}`}
          disabled={busy || !runtimeAvailable}
          onClick={() => setDraft(ticket.label)}
        >
          {ticket.label || <span className="ticket-property-empty">None</span>}
        </button>
      ) : (
        <input
          aria-label="Label"
          className="ticket-property-input"
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save();
            if (event.key === 'Escape') {
              // Escape drops the change instead of closing the ticket.
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
            }
          }}
        />
      )}
      {message}
    </>
  );
}
