/** Plain-language state of a ticket's workflow run, and the view's one primary action when it waits on a person. */
export function ticketRunRow(attention: string | undefined, flowStatus: string | undefined) {
  if (attention === 'Answer needed')
    return { state: 'Waiting for your answer', action: 'Answer question' };
  if (attention === 'Permission needed')
    return { state: 'Waiting for your permission', action: 'Review request' };
  if (attention === 'Recovery needed') return { state: 'Stopped', action: 'Recover run' };
  if (attention === 'Decision needed' || flowStatus === 'waiting_gate')
    return { state: 'Waiting for your review', action: 'Review changes' };
  if (flowStatus === 'completed') return { state: 'Done' };
  if (flowStatus === 'failed') return { state: 'Failed' };
  if (flowStatus === 'cancelled') return { state: 'Cancelled' };
  return { state: 'Running' };
}
