import type { Conversation, RuntimeState } from '../../shared/api/runtime';

export type RecentChat = { id: string; title: string; needsYou: boolean };

/** Sessions that are agent runs: a workflow run's agent, or the session a ticket runs in. */
export function runSessionIds(state: RuntimeState): Set<string> {
  return new Set([
    ...state.sessions.filter((s) => s.workflowRunId).map((s) => s.id),
    ...state.tickets.map((t) => t.executionSessionId).filter((id): id is string => !!id),
  ]);
}

/**
 * Whether a chat is listed in a project, as a chat sits in its project in ChatGPT and Claude
 * Projects. A chat from before projects existed has none and shows in every project.
 */
export function inProject(chat: Conversation, projectId?: string) {
  return !projectId || !chat.projectId || chat.projectId === projectId;
}

function ownChats(state: RuntimeState) {
  const runs = runSessionIds(state);
  return (state.conversations ?? []).filter(
    (c) => !c.helperOf && !c.scheduledTaskId && !c.archived && !runs.has(c.sessionId),
  );
}

const waiting = (state: RuntimeState, chat: Conversation) =>
  ['waiting_approval', 'waiting_question'].includes(
    state.sessions.find((s) => s.id === chat.sessionId)?.status ?? '',
  );

/**
 * A project's own recent chats for the sidebar, under its Chats: pinned first, then newest.
 * Ticket runs, helpers, scheduled runs and archived chats stay on the Chats page.
 */
export function recentChats(state: RuntimeState, projectId?: string, limit = 5): RecentChat[] {
  return ownChats(state)
    .filter((c) => inProject(c, projectId))
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) ||
        (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
    )
    .slice(0, limit)
    .map((c) => ({ id: c.id, title: c.title, needsYou: waiting(state, c) }));
}

/** How many of each project's chats wait for you, so a closed project can show it. */
export function chatsNeedingYou(state: RuntimeState): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const chat of ownChats(state))
    if (chat.projectId && waiting(state, chat))
      counts[chat.projectId] = (counts[chat.projectId] ?? 0) + 1;
  return counts;
}
