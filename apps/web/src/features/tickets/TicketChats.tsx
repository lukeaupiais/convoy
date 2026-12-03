import { MessageSquare } from 'lucide-react';
import type { RuntimeState, Ticket } from '../../shared/api/runtime';
import { formatDateTime } from '../../shared/lib/time';

/**
 * The chats a ticket came from or was linked in, like Linear's link back to a Slack thread.
 * The agent's own run chat is left out: the Workflow tab shows that work.
 */
export function TicketChats({
  state,
  ticket,
  openConversation,
}: {
  state: RuntimeState;
  ticket: Ticket;
  openConversation?: (id: string) => void;
}) {
  const chats = (state.conversations ?? []).filter(
    (conversation) =>
      conversation.linkedTicketIds.includes(ticket.id) &&
      conversation.sessionId !== ticket.executionSessionId,
  );
  if (!chats.length || !openConversation) return null;
  return (
    <section className="ticket-chats" aria-label="Chats">
      <h3>Chats</h3>
      <ul>
        {chats.map((chat) => (
          <li key={chat.id}>
            <button type="button" onClick={() => openConversation(chat.id)}>
              <MessageSquare size={15} aria-hidden="true" />
              <span>{chat.title}</span>
              {chat.updatedAt && <small>{formatDateTime(chat.updatedAt)}</small>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
