import type { Ticket } from '../../shared/api/runtime';

/** The board's quick filters: everyone, only your tickets, or only agents' tickets. */
export type AssigneeFilter = 'all' | 'me' | 'agents';

type Member = { projectId: string; userId: string; displayName: string };

export const assigneeOf = (ticket: Pick<Ticket, 'assignee' | 'agent'>) =>
  ticket.assignee !== undefined
    ? ticket.assignee
    : ticket.agent && ticket.agent !== 'Unassigned'
      ? { kind: 'agent' as const, name: ticket.agent }
      : null;

/** Who a card shows as the assignee: a member's name, an agent's name, Unassigned, or Unavailable person. */
export function assigneeLabel(
  ticket: Pick<Ticket, 'assignee' | 'agent' | 'projectId'>,
  members: Member[] = [],
) {
  const assignee = assigneeOf(ticket);
  if (!assignee) return 'Unassigned';
  if (assignee.kind === 'agent') return assignee.name;
  return (
    members.find((member) => member.userId === assignee.id && member.projectId === ticket.projectId)
      ?.displayName ?? 'Unavailable person'
  );
}

/** Whether a ticket's assignee matches the board's assignee filter. */
export function matchesAssignee(
  ticket: Pick<Ticket, 'assignee' | 'agent'>,
  filter: AssigneeFilter,
  currentUserId?: string,
) {
  const assignee = assigneeOf(ticket);
  if (filter === 'all') return true;
  if (filter === 'agents') return assignee?.kind === 'agent';
  return assignee?.kind === 'user' && assignee.id === currentUserId;
}
