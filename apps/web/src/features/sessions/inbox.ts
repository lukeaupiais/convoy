/** An Inbox row is a mention of you, waits on your review, or reports something that failed. */
export type InboxCategory = 'mention' | 'review' | 'failed';

export const inboxFilters: { category: InboxCategory; label: string }[] = [
  { category: 'mention', label: 'Mentions' },
  { category: 'review', label: 'Reviews' },
  { category: 'failed', label: 'Failed' },
];

/**
 * Which Inbox filter an attention status belongs to. Only something that went wrong is Failed;
 * a run waiting on an approval, an answer, a decision or a nudge to continue waits on your review.
 */
export function inboxCategory(status: string): InboxCategory {
  if (status === 'Mentioned') return 'mention';
  return /fail|recovery|blocked|check what happened/i.test(status) ? 'failed' : 'review';
}

/** The line under an Inbox title: the status, plus the reason unless it only repeats the status. */
export function inboxDetail(status: string, reason?: string): string {
  // A mention's line is what the comment said.
  if (status === 'Mentioned') return `“${reason ?? ''}”`;
  if (!reason) return status;
  return reason.toLowerCase().startsWith(status.toLowerCase()) ? reason : `${status} · ${reason}`;
}

/** The one action a row offers when it can't be answered in place. */
export function inboxAction(category: InboxCategory, status: string) {
  if (category === 'failed') return 'Inspect';
  if (/review/i.test(status)) return 'Review changes';
  if (/answer/i.test(status)) return 'Answer';
  return 'Open';
}
