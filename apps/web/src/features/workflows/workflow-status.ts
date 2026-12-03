/**
 * Run and step statuses as the UI names them: one word per state, the same as the Inbox, the
 * ticket's run and the chat header use.
 */
const statusLabels: Record<string, string> = {
  waiting_gate: 'Decision needed',
  waiting_event: 'Waiting for event',
  awaiting_continue: 'Waiting to continue',
  awaiting_submission: 'Waiting to continue',
  interrupted: 'Failed',
};

export function workflowStatusLabel(status: string) {
  return (
    statusLabels[status] ??
    status.replaceAll('_', ' ').replace(/^./, (value) => value.toUpperCase())
  );
}
