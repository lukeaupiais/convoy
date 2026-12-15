// Pushes the runtime read model to a browser instead of having it poll.
// One connection carries every view a tab needs, so a tab holds one socket.
// Each view's first frame is its full snapshot; later frames carry only the
// top-level keys whose value changed. Losing the connection never affects execution.
const coalesceMs = 100;
const refreshMs = 15000;
const maxViews = 4;
const viewPattern = /^(full|overview|attention|session:(\d{1,10}|chat-[a-f0-9-]{36}))$/;
// A read is shared by every connection showing the same view to the same person until the
// next change, so each change costs one snapshot per distinct view, not one per open tab.
// Clock-driven values (lease expiry) are why a shared read still goes stale after a while.
const sharedReadMs = 1000;
const sharedReads = new WeakMap();

function sharedReader(runtime) {
  let reads = sharedReads.get(runtime);
  if (!reads) {
    const fresh = new Map();
    runtime.subscribe((change) => {
      if (change.type === 'change') fresh.clear();
    });
    sharedReads.set(runtime, (reads = fresh));
  }
  return (key, read) => {
    const cached = reads.get(key);
    if (cached && Date.now() - cached.at < sharedReadMs) return cached.result;
    const result = read().then((state) => (state ? { state, encoded: encode(state) } : null));
    reads.set(key, { at: Date.now(), result });
    return result;
  };
}

export function parseLiveViews(values) {
  const views = [...new Set(values.length ? values : ['full'])];
  if (views.length > maxViews || !views.every((view) => viewPattern.test(view))) return null;
  return views;
}

export async function runtimeLive(req, res, runtime, { views, client, principal, itemPatches = false }) {
  const shared = sharedReader(runtime);
  const readers = views.map((view) => {
    const id = view.startsWith('session:') ? view.slice('session:'.length) : undefined;
    const options = ['overview', 'attention'].includes(view) ? { view } : {};
    const key = JSON.stringify([principal ?? null, client ?? null, view]);
    // One unreadable view (a deleted session) must not take the others down.
    return { view, read: () => shared(key, () => runtime.snapshot(id, client, principal, options).catch(() => null)) };
  });
  let reads = await Promise.all(readers.map((reader) => reader.read()));
  const readAll = async () => {
    reads = await Promise.all(readers.map((reader) => reader.read()));
    return reads.map((read) => read?.state ?? null);
  };
  let states = reads.map((read) => read?.state ?? null);
  if (states.every((state) => !state)) return false;
  if (req.destroyed || res.destroyed) return true;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const sent = reads.map((read) => read?.encoded ?? null);
  const frame = (index) =>
    states[index]
      ? ['snapshot', { view: readers[index].view, state: states[index] }]
      : ['unavailable', { view: readers[index].view }];
  let closed = false;
  let blocked = false;
  let stale = false;
  let reading = false;
  let dirty = false;
  let timer;
  const queued = [];
  const write = (type, data) => {
    if (closed) return;
    if (blocked) {
      queued.push([type, data]);
      return;
    }
    blocked = !res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const drain = () => {
    blocked = false;
    while (queued.length && !blocked) write(...queued.shift());
    if (stale && !blocked) {
      stale = false;
      schedule();
    }
  };
  res.on('drain', drain);
  readers.forEach((_, index) => write(...frame(index)));

  async function refresh() {
    timer = undefined;
    if (closed) return;
    if (reading) {
      dirty = true;
      return;
    }
    reading = true;
    try {
      states = await readAll();
      // Nothing readable any more (access revoked): let the client reconnect.
      if (states.every((state) => !state)) return void res.destroy();
      // A slow socket only needs the newest state, so skip until it drains.
      if (blocked) stale = true;
      else
        states.forEach((state, index) => {
          const next = reads[index]?.encoded ?? null;
          if (!next || !sent[index]) {
            if (Boolean(next) !== Boolean(sent[index])) write(...frame(index));
          } else {
            const patch = diff(sent[index], next, state, itemPatches);
            if (patch) write('patch', { view: readers[index].view, ...patch });
          }
          sent[index] = next;
        });
    } finally {
      reading = false;
      if (dirty) {
        dirty = false;
        schedule();
      }
    }
  }
  function schedule() {
    if (!closed && !timer) timer = setTimeout(refresh, coalesceMs);
  }
  const unsubscribe = runtime.subscribe((change) => {
    if (change.type === 'change') schedule();
  });
  // Some read-model values follow the clock (lease expiry) rather than a save.
  const fallback = setInterval(() => {
    schedule();
    if (!blocked) blocked = !res.write(': heartbeat\n\n');
  }, refreshMs);
  const close = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    res.off('drain', drain);
    queued.length = 0;
    clearTimeout(timer);
    clearInterval(fallback);
  };
  res.on('close', close);
  req.on('aborted', close);
  return true;
}

// A list of records with ids (tickets, workflow runs) is encoded record by record, so a
// change to one record can be sent as that record instead of the whole list.
function encodeValue(value) {
  const keyed = Array.isArray(value) && value.length > 0 &&
    value.every((item) => item && typeof item === 'object' && ['string', 'number'].includes(typeof item.id));
  if (!keyed) return JSON.stringify(value);
  const items = new Map(value.map((item) => [String(item.id), JSON.stringify(item)]));
  if (items.size !== value.length) return JSON.stringify(value);
  return { items, order: [...items.keys()] };
}

function encode(state) {
  return new Map(Object.entries(state).map(([key, value]) => [key, encodeValue(value)]));
}

/**
 * The top-level keys whose value changed. With `itemPatches`, a list where only some records
 * changed is sent as `items[key]`: the changed records, the removed ids and, when it changed,
 * the new order of ids.
 */
function diff(previous, next, state, itemPatches) {
  const set = {};
  const unset = [];
  const items = {};
  for (const [key, value] of next) {
    const before = previous.get(key);
    if (typeof value === 'string' || typeof before !== 'object') {
      if (before !== value) set[key] = state[key] ?? null;
      continue;
    }
    const changed = [...value.items].filter(([id, json]) => before.items.get(id) !== json).map(([id]) => id);
    const removed = before.order.filter((id) => !value.items.has(id));
    const reordered = value.order.length !== before.order.length || value.order.some((id, index) => id !== before.order[index]);
    if (!changed.length && !removed.length && !reordered) continue;
    if (!itemPatches || changed.length + removed.length > value.order.length / 2) {
      set[key] = state[key];
      continue;
    }
    const byId = new Map(state[key].map((item) => [String(item.id), item]));
    items[key] = { set: changed.map((id) => byId.get(id)), unset: removed, ...(reordered ? { order: value.order } : {}) };
  }
  for (const key of previous.keys()) if (!next.has(key)) unset.push(key);
  const listed = Object.keys(items).length > 0;
  return Object.keys(set).length || unset.length || listed ? { set, unset, ...(listed ? { items } : {}) } : null;
}
