/** The plain state a ticket's activity shows for its run, or null when there is no run. */
export function ticketRunState(session) {
  const flow = session?.flow;
  if (!flow) return null;
  if (flow.status === 'completed') return 'finished';
  if (flow.status === 'cancelled') return 'cancelled';
  if (flow.status === 'failed' || session.status === 'failed' || session.status === 'interrupted') return 'failed';
  if (flow.status === 'waiting_gate' || ['awaiting_review', 'waiting_question', 'waiting_approval'].includes(session.status))
    return 'waiting';
  return 'running';
}

const endings = ['finished', 'failed', 'cancelled'];
/** What the activity records for a run state: when it started and how it ended, nothing between. */
const recorded = (runState) => (endings.includes(runState) ? runState : 'started');

/**
 * Turn a ticket's runs into activity as state is saved: one line when a run starts and one when
 * it ends, like a ticket's history in Jira. The run's steps and waits live in its Workflow tab.
 * The first look at a ticket only sets a baseline, so existing runs are not back-filled.
 */
export function createTicketRunActivity({ state, activity, sessionFor }) {
  const seen = new Map();
  const runs = () =>
    state.tickets.flatMap((ticket) => {
      const session = sessionFor(ticket);
      const runState = ticketRunState(session);
      return runState ? [{ ticket, session, key: `${session.flow.id}|${recorded(runState)}` }] : [];
    });
  for (const { ticket, key } of runs()) seen.set(ticket.id, key);
  return {
    observe() {
      for (const { ticket, session, key } of runs()) {
        if (seen.get(ticket.id) === key) continue;
        const sameRun = seen.get(ticket.id)?.startsWith(`${session.flow.id}|`);
        const runState = key.slice(session.flow.id.length + 1);
        // A run that resumes after it ended (a recovery) isn't a new start.
        if (sameRun && runState === 'started') continue;
        seen.set(ticket.id, key);
        activity.recordRun(ticket.id, {
          runId: session.flow.id,
          workflow: session.workflow?.name ?? 'Workflow',
          state: runState,
        });
      }
    },
  };
}
