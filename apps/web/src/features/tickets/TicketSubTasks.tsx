import { useState, type CSSProperties, type ReactElement } from 'react';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { newId } from '../../shared/lib/browser';
import { errorMessage } from '../../shared/lib/error';
import { descendantIds, subTasks } from '../../shared/lib/ticket-tree';
import { columnColor, isDoneStatus } from '../board';
import { assigneeName, ticketAssignee } from './ticket-assignee';
import { ticketStatusPlacement } from './ticket-status';
import './ticket-subtasks.css';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** Linear's sub-issue list: each sub-task's key, title, status and assignee, nested at any depth. */
export function TicketSubTasks({
  state,
  ticket,
  runtimeAvailable,
  onSelectTicket,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
  onSelectTicket: (id: number) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const below = [...descendantIds(state.tickets, ticket.id)];
  const done = below.filter((id) =>
    isDoneStatus(state.tickets.find((t) => t.id === id)?.status ?? ''),
  ).length;
  const add = async () => {
    if (!title.trim()) return;
    setBusy(true);
    setMessage('');
    try {
      await command('createTicket', {
        requestId: newId(),
        projectId: ticket.projectId,
        title: title.trim(),
        parentId: ticket.id,
      });
      setTitle('');
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const rows = (parentId: number, depth: number): ReactElement[] =>
    subTasks(state.tickets, parentId).flatMap((t) => {
      const children = subTasks(state.tickets, t.id).length > 0;
      const open = children && !(collapsed[t.id] ?? depth > 0);
      const column = ticketStatusPlacement(t, state.boards)?.column;
      const assignee = ticketAssignee(t);
      const name = assigneeName(assignee, state.projectMembers);
      return [
        <li key={t.id} className="ticket-subtask" style={{ '--depth': depth } as CSSProperties}>
          {children ? (
            <button
              type="button"
              className="ticket-subtask-toggle"
              aria-label={open ? `Hide sub-tasks of CVY-${t.id}` : `Show sub-tasks of CVY-${t.id}`}
              aria-expanded={open}
              onClick={() => setCollapsed((value) => ({ ...value, [t.id]: open }))}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="ticket-subtask-open"
            onClick={() => onSelectTicket(t.id)}
          >
            <span className="ticket-subtask-key">CVY-{t.id}</span>
            <span className="ticket-subtask-title">{t.title}</span>
          </button>
          <span className="ticket-subtask-status">
            <span
              className="ticket-subtask-dot"
              style={{ background: columnColor(column?.color) }}
              aria-hidden="true"
            />
            {column?.name ?? t.status}
          </span>
          <span
            className={`ticket-subtask-assignee${assignee?.kind === 'agent' ? ' agent' : ''}`}
            title={name}
          >
            {assignee ? initials(name) : ''}
          </span>
        </li>,
        ...(open ? rows(t.id, depth + 1) : []),
      ];
    });
  const list = rows(ticket.id, 0);
  if (!list.length && !adding)
    return runtimeAvailable ? (
      <button type="button" className="ticket-subtask-add" onClick={() => setAdding(true)}>
        <Plus size={14} aria-hidden="true" /> Add sub-task
      </button>
    ) : null;
  return (
    <section className="ticket-subtasks" aria-label="Sub-tasks">
      <h3>
        Sub-tasks
        {below.length > 0 && (
          <>
            <span>
              {done} of {below.length} done
            </span>
            <span
              className="ticket-subtasks-bar"
              style={{ '--done': `${(100 * done) / below.length}%` } as CSSProperties}
            />
          </>
        )}
      </h3>
      <ul>{list}</ul>
      {adding ? (
        <form
          className="ticket-subtask-form"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <input
            aria-label="Sub-task title"
            placeholder="What needs doing?"
            value={title}
            disabled={busy}
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setAdding(false);
            }}
          />
          <button type="submit" className="primary" disabled={busy || !title.trim()}>
            Add
          </button>
          <button type="button" onClick={() => setAdding(false)}>
            Cancel
          </button>
        </form>
      ) : (
        runtimeAvailable && (
          <button type="button" className="ticket-subtask-add" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" /> Add sub-task
          </button>
        )
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
