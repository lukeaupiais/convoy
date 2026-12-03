import { useEffect } from 'react';
import { client, command } from './runtime';

/** How often a tab says it is still here; the daemon forgets a tab after 45 seconds of silence. */
const heartbeatMs = 15_000;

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
export function usePresence(target: PresenceTarget | null, editing?: 'description' | 'page') {
  const key = target ? ('ticketId' in target ? `t${target.ticketId}` : `p${target.pageId}`) : '';
  useEffect(() => {
    if (!target) return;
    const report = () =>
      void command('setPresence', { ...target, ...(editing ? { editing } : {}) }).catch(() => {});
    report();
    const timer = window.setInterval(report, heartbeatMs);
    window.addEventListener('pagehide', leave);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', leave);
      leave();
    };
    // `key` stands for the target's identity; a new object for the same target is not a move.
  }, [key, editing]);
}
