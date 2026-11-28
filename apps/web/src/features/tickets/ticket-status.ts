import type { Board, Ticket } from '../../shared/api/runtime';

/** The board column a ticket's status is read from: a board grouped by status first, then any board placing it. */
export function ticketStatusPlacement(ticket: Ticket, boards: Board[]) {
  const placed = boards
    .filter((board) => board.projectIds.includes(ticket.projectId))
    .flatMap((board) => {
      const columnId = board.tickets?.find((value) => value.ticketId === ticket.id)?.columnId;
      const column = board.columns.find((value) => value.id === columnId);
      return column ? [{ board, column }] : [];
    });
  return (
    placed.find(
      ({ board }) => board.grouping.mode === 'field' && board.grouping.field === 'status',
    ) ??
    placed[0] ??
    null
  );
}
