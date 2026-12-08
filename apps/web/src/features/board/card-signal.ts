import type { Session, Ticket } from '../../shared/api/runtime';
import { sessionRunWord } from '../../shared/lib/run-state';

/** A card's one quiet line: its run's word when it needs you or failed, with the detail as a tip. */
export type CardSignal = { word: 'Needs you' | 'Failed'; detail?: string };

/** The one thing on a card that changes what the person does next, if anything. */
export function cardSignal(
  ticket: Pick<Ticket, 'id' | 'executionStatus' | 'externalPublish' | 'externalLinks'>,
  session?: Session,
): CardSignal | null {
  const word = session
    ? sessionRunWord(session)
    : ticket.executionStatus &&
      sessionRunWord({ status: ticket.executionStatus, activeTicketId: ticket.id } as Session);
  if (word === 'Needs you' || word === 'Failed')
    return session?.queueReason ? { word, detail: session.queueReason } : { word };
  if (ticket.externalPublish) return { word: 'Needs you', detail: 'Publishing needs review' };
  if (ticket.externalLinks?.some((link) => link.syncState === 'error'))
    return { word: 'Failed', detail: 'Sync failed' };
  return null;
}

/** The dot on a card's avatar: its signal, or Working while the ticket's run is underway. */
export function cardDot(
  ticket: Pick<Ticket, 'id' | 'executionStatus' | 'externalPublish' | 'externalLinks'>,
  session?: Session,
): { word: CardSignal['word'] | 'Working'; detail?: string } | null {
  const signal = cardSignal(ticket, session);
  if (signal) return signal;
  const word = session
    ? sessionRunWord(session)
    : ticket.executionStatus &&
      sessionRunWord({ status: ticket.executionStatus, activeTicketId: ticket.id } as Session);
  return word === 'Working' ? { word } : null;
}
