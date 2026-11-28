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

/**
 * Turn run state changes into ticket activity as state is saved. The first look
 * at a ticket only sets a baseline, so existing runs are not back-filled.
 */
export function createTicketRunActivity({ state, activity, sessionFor }) {
  const seen = new Map();
  const runs = () =>
    state.tickets.flatMap((ticket) => {
      const session = sessionFor(ticket);
      const runState = ticketRunState(session);
      return runState ? [{ ticket, session, runState, runId: `${session.flow.id}:${session.flow.instance}` }] : [];
    });
  for (const { ticket, runId, runState } of runs()) seen.set(ticket.id, `${runId}|${runState}`);
  return {
    observe() {
      for (const { ticket, session, runState, runId } of runs()) {
        const key = `${runId}|${runState}`;
        if (seen.get(ticket.id) === key) continue;
        const firstForRun = !seen.get(ticket.id)?.startsWith(`${runId}|`);
        seen.set(ticket.id, key);
        activity.recordRun(ticket.id, {
          runId: session.flow.id,
          workflow: session.workflow?.name ?? 'Workflow',
          state: firstForRun && runState === 'running' ? 'started' : runState,
        });
      }
    },
  };
}
