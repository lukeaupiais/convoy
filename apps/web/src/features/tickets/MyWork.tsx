import type { RuntimeState } from '../../shared/api/runtime';
import { myWork } from './my-work';
import { ticketStatusPlacement } from './ticket-status';
import './my-work.css';

export function MyWorkPage({
  state,
  unavailable,
  openTicket,
}: {
  state: RuntimeState | null;
  /** The connection notice already explains why nothing loaded. */
  unavailable: boolean;
  openTicket: (id: number) => void;
}) {
  const groups = state ? myWork(state.tickets, state.projects, state.currentUser?.id) : [];
  return (
    <section className="my-work-page" aria-label="My work">
      <h1>My work</h1>
      {!state ? (
        !unavailable && <p role="status">Loading…</p>
      ) : !groups.length ? (
        <p>Nothing is assigned to you or waiting for your review.</p>
      ) : (
        groups.map(({ project, rows }) => (
          <section key={project.id} aria-label={project.name}>
            <h2>
              {project.name} <span>{rows.length}</span>
            </h2>
            <ul>
              {rows.map(({ ticket, role }) => (
                <li key={ticket.id}>
                  <button type="button" onClick={() => openTicket(ticket.id)}>
                    <span className="my-work-id">CVY-{ticket.id}</span>
                    <strong>{ticket.title}</strong>
                    <span className="my-work-status">
                      {/* The board column is the status people see on a ticket. */}
                      {ticketStatusPlacement(ticket, state?.boards ?? [])?.column.name ??
                        ticket.status}
                    </span>
                    <span className="my-work-role">{role}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}
