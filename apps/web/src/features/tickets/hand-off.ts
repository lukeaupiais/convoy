import { command, type Placement, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { newId } from '../../shared/lib/browser';
import { startColumn } from './delegate';
import { ticketStatusPlacement } from './ticket-status';

export type HandOffRun = {
  workflowId: string;
  workflowVersion: number;
  model: string;
  placement: Placement;
  /** Continue this chat instead of starting a new one. */
  sessionId?: string;
  profile?: { id: string; version: number } | null;
};

/**
 * Hand a ticket to an agent, as assigning a teammate does: the agent becomes the assignee, the
 * ticket moves to In progress if it hasn't got there yet, and the run starts.
 */
export async function handOff(
  state: RuntimeState,
  ticket: Ticket,
  agent: string,
  run: HandOffRun,
  requestId = newId(),
) {
  let revision = ticket.revision;
  if (ticket.assignee?.kind !== 'agent' || ticket.assignee.name !== agent)
    revision = (
      await command('updateTicket', {
        taskId: ticket.id,
        revision,
        patch: { assignee: { kind: 'agent', name: agent } },
      })
    ).result.revision;
  const placement = ticketStatusPlacement(ticket, state.boards);
  const column = placement && startColumn(placement.board, placement.column.id);
  if (placement && column)
    revision = (
      await command('setBoardPlacement', {
        boardId: placement.board.id,
        ticketId: ticket.id,
        revision,
        placement: { columnId: column.id },
      })
    ).result.revision;
  return command('runTicket', {
    ticketId: ticket.id,
    revision,
    requestId,
    mode: run.sessionId ? 'continue' : 'new',
    sessionId: run.sessionId,
    workflowId: run.workflowId,
    workflowVersion: run.workflowVersion,
    placement: run.placement,
    model: run.model,
    ...(run.profile ? { profile: run.profile } : {}),
  });
}
