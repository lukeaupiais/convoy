import { command, type RuntimeState } from '../../shared/api/runtime';
import { newId } from '../../shared/lib/browser';

/**
 * Opens a fresh chat in the project the person is in, as ChatGPT and Claude do: no form first.
 * An untouched "New chat" in that project is reused, so pressing New chat twice doesn't pile up empty chats.
 * The workspace follows the project's default and can be changed in the chat's Settings.
 */
export async function startChat(state: RuntimeState, projectId?: string) {
  const project = state.projects.find((p) => p.id === projectId) ?? state.projects[0];
  const blank = state.conversations?.find(
    (c) =>
      c.projectId === (project?.id ?? null) &&
      c.title === 'New chat' &&
      !c.linkedTicketIds.length &&
      state.sessions.find((s) => s.id === c.sessionId)?.status === 'idle',
  );
  if (blank) return blank.id;
  const response = await command('createConversation', {
    projectId: project?.id,
    placement: { mode: project ? 'inherit' : 'none' },
    requestId: newId(),
  });
  return response.result.id;
}
