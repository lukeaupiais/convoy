import type { CSSProperties } from 'react';
import { Sailboat } from 'lucide-react';
import type { RuntimeState, Ticket } from '../../shared/api/runtime';
import { nameInitials } from '../../shared/lib/initials';
import { columnColor } from './column-colors';
import { cardDot } from './card-signal';
import { assigneeLabel, assigneeOf } from './assignee-filter';

/** A column's status as Linear draws it: a ring in the column colour, filled once done. */
export function StatusDot({ color, done }: { color?: string; done?: boolean }) {
  return (
    <span
      className={`status-dot${done ? ' is-done' : ''}`}
      style={{ '--dot': columnColor(color) } as CSSProperties}
      aria-hidden="true"
    />
  );
}

/** Who has the card, as an avatar; a small dot says when its run works, needs you or failed. */
export function CardAssignee({ ticket, state }: { ticket: Ticket; state: RuntimeState }) {
  const assignee = assigneeOf(ticket);
  const session = state.sessions.find((value) => value.id === ticket.executionSessionId);
  const dot = cardDot(ticket, session);
  if (!assignee && !dot) return null;
  const name = assigneeLabel(ticket, state.projectMembers);
  const label = [assignee ? name : 'Unassigned', dot?.detail ?? dot?.word]
    .filter(Boolean)
    .join(' · ');
  return (
    <span
      className={`card-avatar${assignee?.kind === 'agent' ? ' is-agent' : ''}${assignee ? '' : ' is-empty'}`}
      title={label}
      aria-label={label}
      role="img"
    >
      {assignee?.kind === 'agent' ? (
        <Sailboat size={13} aria-hidden="true" />
      ) : assignee ? (
        nameInitials(name)
      ) : null}
      {dot && <span className={`card-dot is-${dot.word.toLowerCase().replace(' ', '-')}`} />}
    </span>
  );
}
