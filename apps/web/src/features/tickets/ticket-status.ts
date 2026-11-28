import type { Board, Ticket } from '../../shared/api/runtime';

/** The board column a ticket's status is read from. Every board groups by status, so the first board showing it. */
export function ticketStatusPlacement(ticket: Ticket, boards: Board[]) {
  for (const board of boards.filter((value) => value.projectIds.includes(ticket.projectId))) {
    const columnId = board.tickets?.find((value) => value.ticketId === ticket.id)?.columnId;
    const column = board.columns.find((value) => value.id === columnId);
    if (column) return { board, column };
  }
  return null;
}
