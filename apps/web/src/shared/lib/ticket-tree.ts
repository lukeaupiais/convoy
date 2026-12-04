import type { Project, Ticket } from '../api/runtime';
import { workTypeOf } from './work-types';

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

/**
 * Tickets this one can sit under: the same project, not itself and not one of its own sub-tasks.
 * Top-level types (Epic, Milestone) sit under nothing, and are listed first.
 */
export function parentChoices(
  state: { tickets: Ticket[]; projects: Pick<Project, 'id' | 'workTypes'>[] },
  ticket: Pick<Ticket, 'id' | 'projectId' | 'workType'>,
) {
  const top = (t: Pick<Ticket, 'projectId' | 'workType'>) => Boolean(workTypeOf(state, t).topLevel);
  if (top(ticket)) return [];
  const below = descendantIds(state.tickets, ticket.id);
  return state.tickets
    .filter((t) => t.projectId === ticket.projectId && t.id !== ticket.id && !below.has(t.id))
    .sort((a, b) => Number(top(b)) - Number(top(a)) || a.id - b.id);
}
