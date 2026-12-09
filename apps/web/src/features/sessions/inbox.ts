import type { AttentionItem } from './attention';

/** An Inbox row is a mention of you, waits on you, or reports something that failed. */
export type InboxCategory = 'mention' | 'review' | 'failed';

export const inboxFilters: { category: InboxCategory; label: string }[] = [
  { category: 'review', label: 'Needs you' },
  { category: 'mention', label: 'Mentions' },
  { category: 'failed', label: 'Failed' },
];

/** Which Inbox filter a row's state word belongs to. */
export function inboxCategory(status: string): InboxCategory {
  if (status === 'Mentioned') return 'mention';
  return status === 'Failed' ? 'failed' : 'review';
}

/**
 * The line under an Inbox title. Everything in the Inbox needs you, so that row shows only what
 * it waits on; other states lead with their word.
 */
export function inboxDetail(status: string, reason?: string): string {
  // A mention's line is what the comment said.
  if (status === 'Mentioned') return `“${reason ?? ''}”`;
  if (!reason) return status;
  if (status === 'Needs you') return reason;
  return reason.toLowerCase().startsWith(status.toLowerCase()) ? reason : `${status} · ${reason}`;
}

/** A row's second line: who said what for a mention, otherwise what the row waits on. */
export function inboxLine(item: Pick<AttentionItem, 'status' | 'reason' | 'from'>) {
  if (item.status === 'Mentioned') return `${item.from.name}: “${item.reason ?? ''}”`;
  return inboxDetail(item.status, item.reason);
}

/** The one action a row offers when it can't be answered in place. */
export function inboxAction(item: Pick<AttentionItem, 'status' | 'action'>) {
  if (item.status === 'Failed') return 'Inspect';
  return item.action ?? 'Open';
}
