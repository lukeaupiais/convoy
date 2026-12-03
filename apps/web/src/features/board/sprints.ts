import type { RuntimeState, Sprint, Ticket } from '../../shared/api/runtime';

/** Finished work, named as Done columns are: the same words the daemon uses when a sprint completes. */
export const isDoneStatus = (status: string) =>
  /^(done|complete|completed|closed|shipped)$/i.test(status.trim());

export const isEpic = (ticket: Pick<Ticket, 'workType'>) => ticket.workType === 'epic';

/** A project's sprints that are not complete: the active one first, then planned ones by start date. */
export function openSprints(state: Pick<RuntimeState, 'sprints'>, projectId: string) {
  const rank = (sprint: Sprint) => (sprint.state === 'active' ? 0 : 1);
  return (state.sprints ?? [])
    .filter((sprint) => sprint.projectId === projectId && sprint.state !== 'closed')
    .sort(
      (a, b) => rank(a) - rank(b) || (a.startDate ?? '9999').localeCompare(b.startDate ?? '9999'),
    );
}

const day = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** "Dec 1 – Dec 14", or nothing when the sprint has no dates yet. */
export function sprintDates(sprint: Pick<Sprint, 'startDate' | 'endDate'>) {
  if (!sprint.startDate || !sprint.endDate) return '';
  return `${day(sprint.startDate)} – ${day(sprint.endDate)}`;
}

/** "11 days left", counted to the end of the sprint's last day. */
export function daysLeft(endDate: string, today = new Date()) {
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((Date.parse(`${endDate}T00:00:00Z`) - start) / 86_400_000) + 1;
  if (days < 1) return 'Ended';
  return `${days} day${days === 1 ? '' : 's'} left`;
}
