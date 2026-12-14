import type { RuntimeState } from '../../shared/api/runtime';

export type RecentChat = { id: string; title: string; group: string; needsYou: boolean };

/**
 * Your own recent chats for the sidebar, like Claude and ChatGPT: pinned first, then newest,
 * grouped Today, Yesterday and Earlier. Ticket runs, helpers, scheduled runs and archived chats
 * stay in All chats.
 */
/** Sessions that are agent runs: a workflow run's agent, or the session a ticket runs in. */
export function runSessionIds(state: RuntimeState): Set<string> {
  return new Set([
    ...state.sessions.filter((s) => s.workflowRunId).map((s) => s.id),
    ...state.tickets.map((t) => t.executionSessionId).filter((id): id is string => !!id),
  ]);
}

export function recentChats(state: RuntimeState, now = new Date(), limit = 8): RecentChat[] {
  const runs = runSessionIds(state);
  const day = (iso?: string) => {
    if (!iso) return 'Earlier';
    const date = new Date(iso);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (date.getTime() >= start) return 'Today';
    if (date.getTime() >= start - 86_400_000) return 'Yesterday';
    return 'Earlier';
  };
  return (state.conversations ?? [])
    .filter((c) => !c.helperOf && !c.scheduledTaskId && !c.archived && !runs.has(c.sessionId))
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) ||
        (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
    )
    .slice(0, limit)
    .map((c) => ({
      id: c.id,
      title: c.title,
      group: c.pinned ? 'Pinned' : day(c.updatedAt),
      needsYou: ['waiting_approval', 'waiting_question'].includes(
        state.sessions.find((s) => s.id === c.sessionId)?.status ?? '',
      ),
    }));
}
