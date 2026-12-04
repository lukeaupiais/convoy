import type { Board, RuntimeState, Ticket } from '../../shared/api/runtime';

/** 'all', 'convoy' for tickets made here, or a connection's ID for tickets from that board. */
export type SourceFilter = string;

const links = (ticket: Pick<Ticket, 'externalLinks'>) =>
  (ticket.externalLinks ?? []).filter((link) => !link.container);

/** The sources a project's tickets come from, for the board's Source filter. Empty when only Convoy. */
export function sourceFilters(state: RuntimeState, projectId: string) {
  const ids = new Set<string>();
  for (const binding of state.ticketImportBindings ?? [])
    if (binding.projectId === projectId) ids.add(binding.connectionId);
  for (const ticket of state.tickets ?? [])
    if (ticket.projectId === projectId)
      for (const link of links(ticket)) ids.add(link.connectionId);
  const sources = (state.ticketConnections ?? []).filter((source) => ids.has(source.id));
  if (!sources.length) return [];
  return [
    { value: 'all', label: 'All sources' },
    { value: 'convoy', label: 'Convoy' },
    ...sources.map((source) => ({ value: source.id, label: source.name })),
  ];
}

export function matchesSource(ticket: Pick<Ticket, 'externalLinks'>, filter: SourceFilter) {
  if (filter === 'all') return true;
  if (filter === 'convoy') return links(ticket).length === 0;
  return (ticket.externalLinks ?? []).some((link) => link.connectionId === filter);
}

/**
 * A ticket from a connected board whose status has no column here: it would otherwise sit in the
 * first column looking like it belongs there, so the board shows it apart until it's mapped.
 */
export function needsMapping(board: Board, ticket: Pick<Ticket, 'externalLinks' | 'status'>) {
  return (
    links(ticket).length > 0 &&
    !board.columns.some((column) => String(column.value ?? column.name) === ticket.status)
  );
}
