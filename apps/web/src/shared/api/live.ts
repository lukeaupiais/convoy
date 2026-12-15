import type { RuntimeState } from '../../../../../packages/contracts/src';
import { newId } from '../lib/browser';

/** This tab's id; the daemon keys the active project/team and leases on it. */
export const client = newId();

type ViewListener = (state: RuntimeState | null, failed: boolean) => void;

// One EventSource per tab carries every runtime view on screen, because a
// browser allows only six HTTP/1.1 connections per origin across all tabs.
const views = new Map<string, Set<ViewListener>>();
const states = new Map<string, RuntimeState | null>();
const failed = new Set<string>();
let source: EventSource | null = null;
let openKey = '';
let queued = false;
let retry: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 1000;

function emit(view: string) {
  for (const listener of views.get(view) ?? [])
    listener(states.get(view) ?? null, failed.has(view));
}

function sync() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    const key = [...views.keys()].sort().join('&');
    if (!source || key !== openKey) connect();
  });
}

function connect() {
  source?.close();
  source = null;
  clearTimeout(retry);
  const open = [...views.keys()].sort();
  openKey = open.join('&');
  for (const view of [...states.keys()]) if (!views.has(view)) states.delete(view);
  if (!open.length) return;
  const query = new URLSearchParams({ client, patches: 'items' });
  for (const view of open) query.append('view', view);
  const next = new EventSource(`/api/runtime/live?${query}`);
  source = next;
  const on = (type: string, handle: (data: never) => void) =>
    next.addEventListener(type, (event) => {
      if (source !== next) return;
      try {
        handle(JSON.parse((event as MessageEvent).data) as never);
      } catch {
        /* The next snapshot is authoritative. */
      }
    });
  on('snapshot', ({ view, state }: { view: string; state: RuntimeState }) => {
    retryDelay = 1000;
    states.set(view, state);
    failed.delete(view);
    emit(view);
  });
  on('patch', ({ view, set, unset, items }: LivePatch) => {
    const previous = states.get(view);
    if (!previous) return;
    const state = { ...previous, ...set } as Record<string, unknown>;
    for (const key of unset) delete state[key];
    // A list where only some records changed carries just those; the rest keep their objects.
    for (const [key, change] of Object.entries(items ?? {})) {
      const current = (state[key] as Keyed[] | undefined) ?? [];
      const byId = new Map(current.map((item) => [String(item.id), item]));
      for (const id of change.unset) byId.delete(id);
      for (const item of change.set) byId.set(String(item.id), item);
      const order = change.order ?? current.map((item) => String(item.id));
      state[key] = order.map((id) => byId.get(id)).filter((item) => item !== undefined);
    }
    states.set(view, state as unknown as RuntimeState);
    emit(view);
  });
  on('unavailable', ({ view }: { view: string }) => {
    failed.add(view);
    emit(view);
  });
  next.onerror = () => {
    if (source !== next) return;
    for (const view of open) {
      failed.add(view);
      emit(view);
    }
    // The browser retries dropped streams itself, but not refused ones.
    if (next.readyState === EventSource.CLOSED) {
      retry = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }
  };
}

type Keyed = { id: string | number };
type LivePatch = {
  view: string;
  set: object;
  unset: string[];
  items?: Record<string, { set: Keyed[]; unset: string[]; order?: string[] }>;
};

/** Follow one runtime view (`full`, `overview`, `attention` or `session:<id>`). */
export function watchRuntime(view: string, listener: ViewListener) {
  const listeners = views.get(view) ?? new Set();
  views.set(view, listeners);
  listeners.add(listener);
  if (states.has(view)) listener(states.get(view) ?? null, failed.has(view));
  sync();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      views.delete(view);
      sync();
    }
  };
}

/** Drop cached views and open a fresh connection (Reconnect, or a project/team switch). */
export function reconnectLive() {
  states.clear();
  failed.clear();
  for (const view of views.keys()) emit(view);
  retryDelay = 1000;
  connect();
}
