import type { Ticket, TicketConnection } from '../../shared/api/runtime';
import './ticket-subtasks.css';

/** Jira's breadcrumb: project, then each parent up the sub-task tree, then the key; the source link follows. */
export function TicketBreadcrumb({
  ticket,
  tickets,
  projectName,
  connections = [],
  onSelectTicket,
}: {
  ticket: Ticket;
  tickets: Ticket[];
  projectName: string;
  connections?: TicketConnection[];
  onSelectTicket: (id: number) => void;
}) {
  const ancestors: Ticket[] = [];
  for (
    let at = tickets.find((t) => t.id === ticket.parentId);
    at && !ancestors.includes(at) && at.id !== ticket.id;
    at = tickets.find((t) => t.id === at?.parentId)
  )
    ancestors.unshift(at);
  const link = ticket.externalLinks?.[0];
  const source = link && connections.find((value) => value.id === link.connectionId);
  return (
    <span className="task-id ticket-breadcrumb">
      <span>{projectName}</span>
      {ancestors.map((parent) => (
        <span key={parent.id} className="ticket-breadcrumb-step">
          <span aria-hidden="true">/</span>
          <button
            type="button"
            onClick={() => onSelectTicket(parent.id)}
            title={`CVY-${parent.id}`}
          >
            {parent.title}
          </button>
        </span>
      ))}
      <span aria-hidden="true">/</span>
      <span>CVY-{ticket.id}</span>
      {link && (
        <a
          className="ticket-breadcrumb-source"
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {source?.name ?? link.provider} · {link.remoteKey} ↗
        </a>
      )}
    </span>
  );
}
