import type { PullRequestLink, Session, Ticket } from '../../shared/api/runtime';
import { sessionRunWord } from '../../shared/lib/run-state';
import { recentlyShipped } from '../../shared/lib/shipped';
import { cardSignal, isDoneStatus, isEpic } from '../board';

type Brief = { id: number; title: string };
/** What the harbour shows for one project: open tickets by what is happening to them. Failing covers failed runs and open pull requests with a failed check. */
export type HarbourSummary = {
  needsYou: Brief[];
  failing: Brief[];
  underway: Brief[];
  inPort: Brief[];
  /** Tickets whose pull request merged in the last couple of hours: the ship leaving port. */
  shipped: Brief[];
};

export function harbourSummary(
  tickets: Ticket[],
  sessions: Session[],
  projectId: string | undefined,
  pullRequests: PullRequestLink[] = [],
  now = Date.now(),
): HarbourSummary {
  const summary: HarbourSummary = {
    needsYou: [],
    failing: [],
    underway: [],
    inPort: [],
    shipped: [],
  };
  for (const pull of recentlyShipped(pullRequests, now)) {
    const ticket = tickets.find((t) => t.id === pull.ticketId && t.projectId === projectId);
    if (ticket && !summary.shipped.some((t) => t.id === ticket.id))
      summary.shipped.push({ id: ticket.id, title: ticket.title });
  }
  for (const ticket of tickets) {
    if (ticket.projectId !== projectId || isDoneStatus(ticket.status) || isEpic(ticket)) continue;
    const session = sessions.find((s) => s.id === ticket.executionSessionId);
    const brief = { id: ticket.id, title: ticket.title };
    const signal = cardSignal(ticket, session);
    if (signal?.word === 'Needs you') summary.needsYou.push(brief);
    const redChecks = pullRequests.some(
      (pr) =>
        pr.ticketId === ticket.id &&
        pr.state === 'open' &&
        pr.checks.some((check) => check.state === 'failed'),
    );
    if (signal?.word === 'Failed' || redChecks) summary.failing.push(brief);
    if (session && sessionRunWord(session) === 'Working') summary.underway.push(brief);
    else summary.inPort.push(brief);
  }
  return summary;
}
