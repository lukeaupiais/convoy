import type { Ticket } from '../../shared/api/runtime';
import { isDoneStatus } from './sprints';

export type CardTree = { parentTitle?: string; done: number; total: number };

/** What a card shows of its place in the ticket tree: the parent's title and how many sub-tasks are done. */
export function cardTrees(tickets: Pick<Ticket, 'id' | 'title' | 'status' | 'parentId'>[]) {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const trees = new Map<number, CardTree>();
  const tree = (id: number) => {
    const value = trees.get(id) ?? { done: 0, total: 0 };
    trees.set(id, value);
    return value;
  };
  for (const t of tickets) {
    if (t.parentId === undefined) continue;
    const parent = byId.get(t.parentId);
    if (!parent) continue;
    tree(t.id).parentTitle = parent.title;
    const counts = tree(parent.id);
    counts.total += 1;
    if (isDoneStatus(t.status)) counts.done += 1;
  }
  return trees;
}
