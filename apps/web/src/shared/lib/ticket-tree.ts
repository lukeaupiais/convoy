import type { Ticket } from '../api/runtime';

type Node = Pick<Ticket, 'id' | 'parentId'>;

/** A ticket's direct sub-tasks, in ticket order. */
export const subTasks = <T extends Node>(tickets: T[], id: number) =>
  tickets.filter((t) => t.parentId === id);

/** Every ticket under this one, at any depth. */
export function descendantIds(tickets: Node[], id: number) {
  const found = new Set<number>();
  const walk = (parent: number) =>
    subTasks(tickets, parent).forEach((t) => {
      if (found.has(t.id)) return;
      found.add(t.id);
      walk(t.id);
    });
  walk(id);
  return found;
}

/** Tickets this one can sit under: the same project, not itself and not one of its own sub-tasks. Epics first. */
export function parentChoices(
  tickets: Ticket[],
  ticket: Pick<Ticket, 'id' | 'projectId' | 'workType'>,
) {
  if (ticket.workType === 'epic') return [];
  const below = descendantIds(tickets, ticket.id);
  return tickets
    .filter((t) => t.projectId === ticket.projectId && t.id !== ticket.id && !below.has(t.id))
    .sort((a, b) => Number(b.workType === 'epic') - Number(a.workType === 'epic') || a.id - b.id);
}
