/** Plain-language state of a ticket's workflow run, and the view's one primary action when it waits on a person. */
export function ticketRunRow(attention: string | undefined, flowStatus: string | undefined) {
  if (attention === 'Answer required')
    return { state: 'Waiting for your answer', action: 'Answer question' };
  if (attention === 'Permission required')
    return { state: 'Waiting for your permission', action: 'Review request' };
  if (attention === 'Recovery required') return { state: 'Stopped', action: 'Recover run' };
  if (attention === 'Decision required' || flowStatus === 'waiting_gate')
    return { state: 'Waiting for your review', action: 'Review changes' };
  if (flowStatus === 'completed') return { state: 'Done' };
  if (flowStatus === 'failed') return { state: 'Failed' };
  if (flowStatus === 'cancelled') return { state: 'Cancelled' };
  return { state: 'Running' };
}
