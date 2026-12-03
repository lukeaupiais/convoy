import { Activity, ArrowUpRight, Siren } from 'lucide-react';
import type { RuntimeState, Ticket } from '../../shared/api/runtime';
import { formatDateTime } from '../../shared/lib/time';
import './ticket-pull-requests.css';

/** The production errors and alerts a ticket was made from, linked back to their source. */
export function TicketProductionLinks({ state, ticket }: { state: RuntimeState; ticket: Ticket }) {
  const links = (state.productionErrorLinks ?? []).filter((link) => link.ticketId === ticket.id);
  if (!links.length) return null;
  return (
    <section className="ticket-pull-requests" aria-label="Production">
      <div className="ticket-pull-heading">
        <h3>Production</h3>
      </div>
      <ul>
        {links.map((link) => {
          const Icon = link.kind === 'alert' ? Siren : Activity;
          return (
            <li key={link.id} className="ticket-pull">
              <Icon size={16} aria-hidden="true" />
              <div>
                <strong>{link.title}</strong>
                <p>
                  <span>{link.kind === 'alert' ? 'Alert' : link.shortId}</span>
                  {link.culprit && <code>{link.culprit}</code>}
                  <span>ticket made {formatDateTime(link.createdAt)}</span>
                </p>
              </div>
              <div className="ticket-pull-actions">
                <a className="ticket-text-action" href={link.url} target="_blank" rel="noreferrer">
                  Open
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
