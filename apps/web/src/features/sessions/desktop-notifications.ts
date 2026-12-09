import { useEffect, useRef, useState } from 'react';
import type { RuntimeState } from '../../shared/api/runtime';
import { sessionRunWord } from '../../shared/lib/run-state';
import type { AttentionItem, AttentionTarget } from './attention';

/** What this browser tells you about while Convoy is in the background. */
export type NotificationPrefs = { enabled: boolean; needsYou: boolean; finished: boolean };

const key = 'convoy.notifications.v1';
const defaults: NotificationPrefs = { enabled: false, needsYou: true, finished: true };
const listeners = new Set<() => void>();

export const notificationsSupported = () => typeof Notification !== 'undefined';

export function readNotificationPrefs(): NotificationPrefs {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) ?? '{}') };
  } catch {
    return defaults;
  }
}

export function useNotificationPrefs() {
  const [prefs, setPrefs] = useState(readNotificationPrefs);
  useEffect(() => {
    const update = () => setPrefs(readNotificationPrefs());
    listeners.add(update);
    return () => void listeners.delete(update);
  }, []);
  return [
    prefs,
    (patch: Partial<NotificationPrefs>) => {
      localStorage.setItem(key, JSON.stringify({ ...readNotificationPrefs(), ...patch }));
      listeners.forEach((listener) => listener());
    },
  ] as const;
}

/** Shows one desktop notification; clicking it brings Convoy forward and opens what it's about. */
export function showNotification(title: string, body: string, tag: string, open?: () => void) {
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  const notification = new Notification(title, { body, tag, icon: '/favicon.svg' });
  notification.onclick = () => {
    window.focus();
    open?.();
    notification.close();
  };
}

const active = ['Working', 'Queued'];

/**
 * Desktop notifications while Convoy isn't in front: a new Inbox item ("needs you") and an
 * agent that stops working, done or failed ("finished"). What was already there when the page
 * loaded doesn't notify.
 */
export function useDesktopNotifications(
  state: RuntimeState | null,
  items: AttentionItem[],
  open: (target: AttentionTarget) => void,
) {
  const [prefs] = useNotificationPrefs();
  const seenItems = useRef<Set<string> | null>(null);
  const words = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!state) return;
    const background = document.hidden || !document.hasFocus();
    const notify = prefs.enabled && background;
    const firstItems = !seenItems.current;
    const previousItems = seenItems.current ?? new Set<string>();
    seenItems.current = new Set(items.map((item) => item.id));
    if (!firstItems && notify && prefs.needsYou)
      for (const item of items)
        if (!previousItems.has(item.id) && item.status !== 'Failed')
          showNotification(
            item.mentionId
              ? `${item.from.name} mentioned you · ${item.title}`
              : `${item.status} · ${item.title}`,
            item.reason ?? 'Open Convoy to answer.',
            item.id,
            () => open(item.target),
          );
    const firstWords = !words.current;
    const previousWords = words.current ?? new Map<string, string>();
    words.current = new Map(state.sessions.map((s) => [s.id, sessionRunWord(s)]));
    if (firstWords || !notify || !prefs.finished) return;
    for (const session of state.sessions) {
      const word = sessionRunWord(session);
      const before = previousWords.get(session.id);
      // A run that failed before it was ever seen working, such as a scheduled run that couldn't start.
      const stopped = before === undefined ? word === 'Failed' : active.includes(before);
      if (!stopped || !['Done', 'Failed'].includes(word)) continue;
      const conversationId = session.conversationId;
      showNotification(
        `${word} · ${session.title}`,
        word === 'Done' ? 'The agent finished.' : 'The agent stopped with an error.',
        `finished-${session.id}`,
        conversationId ? () => open({ kind: 'conversation', id: conversationId }) : undefined,
      );
    }
  }, [state, items, prefs, open]);
}
