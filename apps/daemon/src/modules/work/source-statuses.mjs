/**
 * Matching a source's own statuses (Linear workflow states, ClickUp statuses) to board columns, so
 * moves sync both ways. Convoy fills the table by name, then by the kind of status; people fix the rest.
 */
const kindHints = {
  backlog: [/backlog/i],
  unstarted: [/^(ready|to ?do|selected|next)/i],
  started: [/progress|doing|started|active/i],
  completed: [/^(done|complete|completed|closed|shipped)$/i],
  canceled: [/^(done|complete|completed|closed)$/i],
};

/** The statuses a project's tickets can have: its boards' column values, in board order. */
export function projectStatuses(state, projectId) {
  const values = [];
  for (const board of state.boards ?? [])
    if (!board.projectIds?.length || board.projectIds.includes(projectId))
      for (const column of board.columns ?? []) if (column.value && !values.includes(column.value)) values.push(column.value);
  return values;
}

/** Fill unmatched source statuses, keeping every choice already made. */
export function matchStatuses(remote, columns, current = {}) {
  const statusMap = { ...(current.statusMap ?? {}) };
  for (const status of remote) {
    if (statusMap[status.name] !== undefined || !columns.length) continue;
    const byName = columns.find(column => column.toLowerCase() === status.name.toLowerCase());
    const byKind = (kindHints[status.type] ?? []).map(hint => columns.find(column => hint.test(column))).find(Boolean);
    const fallback = ['completed', 'canceled'].includes(status.type) ? columns.at(-1) : columns[0];
    statusMap[status.name] = byName ?? byKind ?? fallback;
  }
  const statusTargets = { ...(current.statusTargets ?? {}) };
  for (const column of columns) {
    if (statusTargets[column] !== undefined) continue;
    const sources = remote.filter(status => statusMap[status.name] === column);
    const pick = sources.find(status => status.name.toLowerCase() === column.toLowerCase()) ??
      sources.find(status => status.type !== 'canceled') ?? sources[0];
    if (pick) statusTargets[column] = pick.name;
  }
  // A source with few statuses (GitHub's open and closed) covers every other column with its fallback.
  const covering = remote.find(status => status.fallback);
  if (covering) for (const column of columns.slice(0, -1)) statusTargets[column] ??= covering.name;
  return { statusMap, statusTargets };
}

/** The source status a move to this Convoy status sets, or undefined when none is unambiguous. */
export function statusTarget(source, status) {
  if (source.statusTargets) return source.statusTargets[status];
  const matches = Object.entries(source.manifest?.values?.status ?? {}).filter(([, value]) => value === status);
  return matches.length === 1 ? matches[0][0] : undefined;
}

/** Whether a ticket in this Convoy status already agrees with the source status, so it stays put. */
export const agreesWith = (source, status, raw) =>
  status !== undefined && raw !== undefined && Boolean(source.statusTargets) && source.statusTargets[status] === raw;

/** The Convoy status a source status means. */
export const mappedStatus = (source, raw) =>
  (source.statusTargets ? source.statusMap : source.manifest?.values?.status)?.[raw];
