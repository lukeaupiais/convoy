/** Run and step statuses as the workflow UI names them. */
const statusLabels: Record<string, string> = {
  waiting_gate: 'Decision needed',
  waiting_event: 'Waiting for event',
  awaiting_continue: 'Ready to continue',
  awaiting_submission: 'Output needed',
};

export function workflowStatusLabel(status: string) {
  return (
    statusLabels[status] ??
    status.replaceAll('_', ' ').replace(/^./, (value) => value.toUpperCase())
  );
}
