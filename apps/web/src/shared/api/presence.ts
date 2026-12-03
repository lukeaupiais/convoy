import { useEffect, useSyncExternalStore } from 'react';
import { client, command } from './runtime';

/** How often a tab says it is still here; the daemon forgets a tab after 45 seconds of silence. */
const heartbeatMs = 15_000;

type Editing = 'description' | 'page';

// What this tab is editing, set by whichever editor is open and sent with its presence.
let editingNow: Editing | undefined;
const editingListeners = new Set<() => void>();
const setEditingNow = (value: Editing | undefined) => {
  editingNow = value;
  for (const listener of editingListeners) listener();
};
const subscribeEditing = (listener: () => void) => {
  editingListeners.add(listener);
  return () => editingListeners.delete(listener);
};

/** While `active`, tell others this tab is editing `what` on the ticket or page it is on. */
export function useEditingPresence(active: boolean, what: Editing) {
  useEffect(() => {
    if (!active) return;
    setEditingNow(what);
    return () => {
      if (editingNow === what) setEditingNow(undefined);
    };
  }, [active, what]);
}

export type PresenceTarget = { ticketId: number } | { pageId: string };

function leave() {
  // keepalive lets the departure reach the daemon while the tab is closing.
  void fetch('/api/runtime', {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-Convoy-Client': client },
    body: JSON.stringify({ action: 'setPresence', client }),
  }).catch(() => {});
}

/** Tell others this tab is on a ticket or wiki page, and whether it is editing there, until it leaves. */
export function usePresence(target: PresenceTarget | null, explicitEditing?: Editing) {
  const sharedEditing = useSyncExternalStore(subscribeEditing, () => editingNow);
  const editing = explicitEditing ?? sharedEditing;
  const key = target ? ('ticketId' in target ? `t${target.ticketId}` : `p${target.pageId}`) : '';
  // `key` stands for the target's identity; a new object for the same target is not a move.
  useEffect(() => {
    if (!target) return;
    const report = () =>
      void command('setPresence', { ...target, ...(editing ? { editing } : {}) }).catch(() => {});
    report();
    const timer = window.setInterval(report, heartbeatMs);
    return () => window.clearInterval(timer);
  }, [key, editing]);
  // Leaving is its own effect, so starting or stopping an edit is not a departure.
  useEffect(() => {
    if (!key) return;
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [key]);
}
