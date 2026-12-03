/**
 * Who is looking at which ticket or wiki page right now. Each browser tab
 * reports where it is every few seconds; an entry lapses when its tab stops
 * reporting. Presence is never persisted and never audited: it is a view hint,
 * like a cursor, not a record.
 */
export const presenceTtlMs = 45_000;

export function createPresence({ now = Date.now, onChange = () => {}, ttlMs = presenceTtlMs } = {}) {
  const entries = new Map();
  const same = (a, b) =>
    a?.userId === b?.userId &&
    a?.projectId === b?.projectId &&
    a?.target.kind === b?.target.kind &&
    a?.target.id === b?.target.id &&
    a?.editing === b?.editing;

  function prune() {
    const cutoff = now() - ttlMs;
    let changed = false;
    for (const [client, entry] of entries)
      if (entry.at < cutoff) {
        entries.delete(client);
        changed = true;
      }
    if (changed) onChange();
  }
  const timer = setInterval(prune, Math.max(1000, Math.floor(ttlMs / 3)));
  timer.unref?.();

  return {
    /** Record where one tab is, or that it left (`entry` null). Only real moves notify viewers. */
    set(client, entry) {
      const previous = entries.get(client);
      if (!entry) {
        if (entries.delete(client)) onChange();
        return;
      }
      const at = now();
      const moved = !same(previous, entry);
      entries.set(client, { ...entry, at, since: moved ? at : previous.since });
      if (moved) onChange();
    },
    /** Others present in the given projects; a person never sees their own tabs. */
    list(projectIds = [], userId) {
      const cutoff = now() - ttlMs;
      const visible = new Set(projectIds);
      const people = new Map();
      for (const entry of entries.values()) {
        if (entry.at < cutoff || entry.userId === userId || !visible.has(entry.projectId)) continue;
        // Two tabs of one person on one target show once; editing wins over viewing.
        const key = `${entry.userId}\u0000${entry.target.kind}\u0000${entry.target.id}`;
        const seen = people.get(key);
        if (!seen || (!seen.editing && entry.editing) || (seen.editing === entry.editing && seen.at < entry.at))
          people.set(key, entry);
      }
      return [...people.values()]
        .sort((a, b) => a.since - b.since)
        .map(({ userId: id, displayName, projectId, target, editing, since }) => ({
          userId: id,
          displayName,
          projectId,
          ...(target.kind === 'ticket' ? { ticketId: target.id } : { pageId: target.id }),
          ...(editing ? { editing } : {}),
          since,
        }));
    },
    close() {
      clearInterval(timer);
      entries.clear();
    },
  };
}
