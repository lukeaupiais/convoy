export type InboxCategory = 'review' | 'decision' | 'failure';

export const inboxFilters: { category: InboxCategory; label: string }[] = [
  { category: 'review', label: 'Reviews' },
  { category: 'decision', label: 'Decisions' },
  { category: 'failure', label: 'Failures' },
];

/** Which Inbox filter an attention status belongs to; anything not waiting on a choice is a failure to inspect. */
export function inboxCategory(status: string): InboxCategory {
  if (/review/i.test(status)) return 'review';
  if (/decision|answer|question|permission|approval/i.test(status)) return 'decision';
  return 'failure';
}

/** The line under an Inbox title: the status, plus the reason unless it only repeats the status. */
export function inboxDetail(status: string, reason?: string): string {
  if (!reason) return status;
  return reason.toLowerCase().startsWith(status.toLowerCase()) ? reason : `${status} · ${reason}`;
}

export const inboxAction: Record<InboxCategory, string> = {
  review: 'Review changes',
  decision: 'Decide',
  failure: 'Inspect',
};
