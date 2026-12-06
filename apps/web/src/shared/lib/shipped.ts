import type { PullRequestLink } from '../api/runtime';

/** How long a shipped ticket's ship stays in view, sailing out of the harbour. */
export const LEAVING_HOURS = 2;

/**
 * The pull request that shipped a ticket: its most recently merged one, once none is still open.
 * GitHub stays the record; a merged pull request is what Convoy calls shipped.
 */
export function shippedPull(pullRequests: PullRequestLink[] | undefined, ticketId: number) {
  const own = (pullRequests ?? []).filter((pull) => pull.ticketId === ticketId);
  if (own.some((pull) => pull.state === 'open')) return undefined;
  return own
    .filter((pull) => pull.state === 'merged')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/** Tickets whose pull request merged in the last few hours, newest first. */
export function recentlyShipped(
  pullRequests: PullRequestLink[] | undefined,
  now = Date.now(),
  hours = LEAVING_HOURS,
) {
  const since = now - hours * 3_600_000;
  return (pullRequests ?? [])
    .filter((pull) => pull.state === 'merged' && Date.parse(pull.updatedAt) >= since)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
