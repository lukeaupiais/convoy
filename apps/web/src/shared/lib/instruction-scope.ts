import type { RuntimeCommandInputMap } from '../api/runtime';

/** How each instruction scope is named to people, in the order instructions combine. */
export const instructionScopeLabel: Record<
  RuntimeCommandInputMap['publishInstruction']['scope'],
  string
> = {
  organization: 'Organization',
  user: 'User',
  project: 'Project',
  skill: 'Reusable skill',
  environment: 'Environment',
  task: 'Ticket',
};
