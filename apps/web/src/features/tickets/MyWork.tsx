import { useState, type CSSProperties } from 'react';
import { ChevronsUp } from 'lucide-react';
import type { RuntimeState } from '../../shared/api/runtime';
import { columnColor, isDoneStatus } from '../board';
import { myWork, type MyWorkRow } from './my-work';
import { ticketStatusPlacement } from './ticket-status';
import './my-work.css';

const tabs = [
  { role: 'Assigned', label: 'Assigned', empty: 'Nothing is assigned to you.' },
  { role: 'Review', label: 'To review', empty: 'Nothing is waiting for your review.' },
] as const;

/** Linear's My issues: the tickets you have or review, in quiet rows grouped by project. */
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
  const [tab, setTab] = useState<MyWorkRow['role']>('Assigned');
  const groups = state ? myWork(state.tickets, state.projects, state.currentUser?.id) : [];
  const count = (role: MyWorkRow['role']) =>
    groups.reduce((n, g) => n + g.rows.filter((r) => r.role === role).length, 0);
  const shown = groups
    .map((g) => ({ ...g, rows: g.rows.filter((r) => r.role === tab) }))
    .filter((g) => g.rows.length);
  return (
    <section className="my-work-page" aria-label="My work">
      <h1>My work</h1>
      <div className="my-work-tabs" role="tablist" aria-label="Show">
        {tabs.map((t) => (
          <button
            key={t.role}
            type="button"
            role="tab"
            aria-selected={tab === t.role}
            onClick={() => setTab(t.role)}
          >
            {t.label} <span>{count(t.role)}</span>
          </button>
        ))}
      </div>
      {!state ? (
        !unavailable && <p role="status">Loading…</p>
      ) : !shown.length ? (
        <p>{tabs.find((t) => t.role === tab)!.empty}</p>
      ) : (
        shown.map(({ project, rows }) => (
          <section key={project.id} aria-label={project.name}>
            <h2>
              {project.name} <span>{rows.length}</span>
            </h2>
            <ul>
              {rows.map(({ ticket }) => {
                // The board column is the status people see on a ticket.
                const column = ticketStatusPlacement(ticket, state.boards ?? [])?.column;
                const status = column?.name ?? ticket.status;
                return (
                  <li key={ticket.id}>
                    <button type="button" onClick={() => openTicket(ticket.id)}>
                      <span className="my-work-priority">
                        {ticket.priority === 'High' && (
                          <ChevronsUp size={14} aria-label="High priority" />
                        )}
                      </span>
                      <span className="my-work-id">CVY-{ticket.id}</span>
                      <span
                        className={`my-work-dot${isDoneStatus(status) ? ' is-done' : ''}`}
                        style={{ '--dot': columnColor(column?.color) } as CSSProperties}
                        title={status}
                        role="img"
                        aria-label={status}
                      />
                      <strong>{ticket.title}</strong>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}
