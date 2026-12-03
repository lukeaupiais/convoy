import type { RuntimeState, Session, Ticket } from '../../shared/api/runtime';
import { usePresence } from '../../shared/api/presence';
import { PresenceStack, type PresenceEntry } from '../../shared/ui/PresenceStack';
import { runSteps } from './run-steps';
import { ticketAssignee } from './ticket-assignee';

/** The agent working on this ticket right now, if its run is moving rather than queued, waiting or done. */
function workingAgent(ticket: Ticket, session: Session | undefined): PresenceEntry | null {
  const assignee = ticketAssignee(ticket);
  if (assignee?.kind !== 'agent' || session?.status !== 'running') return null;
  const step = runSteps(session, undefined, Date.now()).find((value) => value.state === 'running');
  if (session.flow && !step) return null;
  return {
    key: `agent:${assignee.name}`,
    name: assignee.name,
    doing: step ? `Working · ${step.name}` : 'Working',
    agent: true,
    working: true,
  };
}

/** Who else has this ticket open, and the agent working on it, beside the ticket's menu. */
export function TicketPresence({
  state,
  ticket,
  session,
}: {
  state: RuntimeState | null;
  ticket: Ticket;
  session?: Session;
}) {
  usePresence({ ticketId: ticket.id });
  const people: PresenceEntry[] = (state?.presence ?? [])
    .filter((entry) => entry.ticketId === ticket.id)
    .map((entry) => ({
      key: `user:${entry.userId}`,
      name: entry.displayName,
      doing: entry.editing ? 'Editing' : 'Viewing',
    }));
  const agent = workingAgent(ticket, session);
  return <PresenceStack entries={agent ? [...people, agent] : people} />;
}
