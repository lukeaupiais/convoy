import type { Ticket } from '../../shared/api/runtime';

export type CardSignal = { text: string; tone: 'attention' | 'danger' };

const executionSignals: Record<string, CardSignal> = {
  awaiting_review: { text: 'Needs your review', tone: 'attention' },
  waiting_gate: { text: 'Needs your review', tone: 'attention' },
  waiting_question: { text: 'Needs your answer', tone: 'attention' },
  waiting_approval: { text: 'Needs your permission', tone: 'attention' },
  failed: { text: 'Run failed', tone: 'danger' },
  interrupted: { text: 'Run stopped', tone: 'danger' },
};

/** The one thing on a card that changes what the person does next, if anything. */
export function cardSignal(
  ticket: Pick<Ticket, 'executionStatus' | 'externalPublish' | 'externalLinks'>,
): CardSignal | null {
  const execution = executionSignals[ticket.executionStatus ?? ''];
  if (execution) return execution;
  if (ticket.externalPublish) return { text: 'Publishing needs review', tone: 'danger' };
  if (ticket.externalLinks?.some((link) => link.syncState === 'error'))
    return { text: 'Sync failed', tone: 'danger' };
  return null;
}
