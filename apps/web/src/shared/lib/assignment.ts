/** How the state of a chat's or run's place on a runner reads. */
const labels: Record<string, string> = {
  reserved: 'Starting',
  running: 'Running',
  released: 'Finished',
  uncertain: 'Lost track',
};

export const assignmentStateLabel = (state: string) => labels[state] ?? state;
