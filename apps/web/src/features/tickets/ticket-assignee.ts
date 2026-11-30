import type { Ticket, TicketAssignee } from '../../shared/api/runtime';

export const knownAgents = ['Claude Code', 'Codex', 'OpenCode', 'Pi'];

type Member = { userId: string; displayName: string };

/** A ticket's assignee, read from its agent label when an older daemon sends none. */
export const ticketAssignee = (ticket: Pick<Ticket, 'assignee' | 'agent'>): TicketAssignee =>
  ticket.assignee !== undefined
    ? ticket.assignee
    : ticket.agent && ticket.agent !== 'Unassigned'
      ? { kind: 'agent', name: ticket.agent }
      : null;

/** A picker value for an assignee: `user:<id>`, `agent:<name>` or empty for nobody. */
export const assigneeValue = (assignee: TicketAssignee | undefined) =>
  !assignee ? '' : assignee.kind === 'user' ? `user:${assignee.id}` : `agent:${assignee.name}`;

export function parseAssignee(value: string): TicketAssignee {
  if (value.startsWith('user:')) return { kind: 'user', id: value.slice(5) };
  if (value.startsWith('agent:')) return { kind: 'agent', name: value.slice(6) };
  return null;
}

/** How an assignee reads: a member's name, an agent's name, Unassigned, or Unavailable person for someone who left. */
export function assigneeName(assignee: TicketAssignee | undefined, members: Member[] = []) {
  if (!assignee) return 'Unassigned';
  if (assignee.kind === 'agent') return assignee.name;
  return (
    members.find((member) => member.userId === assignee.id)?.displayName ?? 'Unavailable person'
  );
}

/** Picker choices: people first, then agents, keeping the current assignee even if it is not listed. */
export function assigneeChoices(current: TicketAssignee | undefined, members: Member[]) {
  const people = members.map((member) => ({
    value: `user:${member.userId}`,
    label: member.displayName,
    group: 'Person' as const,
  }));
  const agents = [
    ...new Set([...knownAgents, ...(current?.kind === 'agent' ? [current.name] : [])]),
  ].map((name) => ({ value: `agent:${name}`, label: name, group: 'Agent' as const }));
  const currentValue = assigneeValue(current);
  const missing =
    current?.kind === 'user' && !people.some((person) => person.value === currentValue)
      ? [{ value: currentValue, label: 'Unavailable person', group: 'Person' as const }]
      : [];
  return [...people, ...missing, ...agents];
}
