import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { Conversation, RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { linkTicketToChat } from './ticket-from-message';
import './link-ticket-dialog.css';

/** Picks one of the project's tickets to link to a chat, like Linear's "Link to issue". */
export function LinkTicketDialog({
  state,
  conversation,
  close,
}: {
  state: RuntimeState;
  conversation: Conversation;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => dialog.current?.showModal(), []);
  const words = query.trim().toLowerCase();
  const tickets = state.tickets
    .filter(
      (ticket) =>
        ticket.projectId === conversation.projectId &&
        !conversation.linkedTicketIds.includes(ticket.id) &&
        `cvy-${ticket.id} ${ticket.title}`.toLowerCase().includes(words),
    )
    .sort((a, b) => b.id - a.id)
    .slice(0, 50);
  async function link(ticketId: number) {
    setBusy(true);
    setError('');
    try {
      await linkTicketToChat(conversation.sessionId, ticketId);
      close();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="link-ticket-dialog"
      aria-label="Link a ticket"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) close();
      }}
    >
      <label className="link-ticket-search">
        <Search size={15} aria-hidden="true" />
        <input
          autoFocus
          aria-label="Search tickets"
          placeholder="Link a ticket…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && tickets[0] && !busy) void link(tickets[0].id);
          }}
        />
      </label>
      <ul>
        {tickets.map((ticket) => (
          <li key={ticket.id}>
            <button type="button" disabled={busy} onClick={() => void link(ticket.id)}>
              <span>CVY-{ticket.id}</span>
              {ticket.title}
            </button>
          </li>
        ))}
      </ul>
      {!tickets.length && <p>No tickets found.</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
