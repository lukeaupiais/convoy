import { command } from '../../shared/api/runtime';

/**
 * A ticket title and description from a chat message, like Slack's and Linear's
 * "Create issue from message": the first line becomes the title, the message the description.
 */
export function ticketDraftFromMessage(text: string) {
  const lines = text.trim().split('\n');
  const plain = (value: string) =>
    value
      .replace(/^\s*(#{1,6}|[-*+>]|\d+[.)])\s+/, '')
      .replace(/[*_`]/g, '')
      .trim();
  const first = lines.findIndex((value) => plain(value));
  const line = first < 0 ? '' : plain(lines[first]);
  const title =
    line.length <= 120
      ? line
      : `${line
          .slice(0, 119)
          .replace(/\s+\S*$/, '')
          .trimEnd()}…`;
  // A short first line is the message's own heading, so the description starts after it.
  const rest = lines
    .slice(first + 1)
    .join('\n')
    .trim();
  return { title, description: line.length <= 120 && rest ? rest : text.trim() };
}

/** Links a ticket to a chat, so the chat shows it inline and the ticket lists the chat. */
export async function linkTicketToChat(sessionId: string, ticketId: number) {
  await command('claim', { sessionId, label: 'Web chat' });
  await command('linkTicket', { sessionId, ticketId });
}
