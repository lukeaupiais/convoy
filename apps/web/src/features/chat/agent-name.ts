import type { RuntimeState } from '../../shared/api/runtime';

/** Who speaks in a chat: the agent assigned to the ticket this chat runs, otherwise Convoy. */
export function agentName(
  state: Partial<Pick<RuntimeState, 'tickets'>> | null | undefined,
  sessionId: string,
) {
  const assignee = state?.tickets?.find((t) => t.executionSessionId === sessionId)?.assignee;
  return assignee?.kind === 'agent' ? assignee.name : 'Convoy';
}
