// Pushes the runtime read model to a browser instead of having it poll.
// One connection carries every view a tab needs, so a tab holds one socket.
// Each view's first frame is its full snapshot; later frames carry only the
// top-level keys whose value changed. Losing the connection never affects execution.
const coalesceMs = 100;
const refreshMs = 15000;
const maxViews = 4;
const viewPattern = /^(full|overview|attention|session:(\d{1,10}|chat-[a-f0-9-]{36}))$/;

export function parseLiveViews(values) {
  const views = [...new Set(values.length ? values : ['full'])];
  if (views.length > maxViews || !views.every((view) => viewPattern.test(view))) return null;
  return views;
}

export async function runtimeLive(req, res, runtime, { views, client, principal }) {
  const readers = views.map((view) => {
    const id = view.startsWith('session:') ? view.slice('session:'.length) : undefined;
    const options = ['overview', 'attention'].includes(view) ? { view } : {};
    // One unreadable view (a deleted session) must not take the others down.
    return { view, read: () => runtime.snapshot(id, client, principal, options).catch(() => null) };
  });
  const readAll = () => Promise.all(readers.map((reader) => reader.read()));
  let states = await readAll();
  if (states.every((state) => !state)) return false;
  if (req.destroyed || res.destroyed) return true;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const sent = states.map((state) => (state ? encode(state) : null));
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
          const next = state ? encode(state) : null;
          if (!next || !sent[index]) {
            if (Boolean(next) !== Boolean(sent[index])) write(...frame(index));
          } else {
            const patch = diff(sent[index], next, state);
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
  const visible = (projectId) =>
    projectId === undefined ||
    states.some((state) => (state?.projects ?? []).some((project) => project.id === projectId));
  const unsubscribe = runtime.subscribe((change) => {
    if (change.type === 'change') schedule();
    else if (change.type === 'signal' && visible(change.projectId)) write(change.event, change.data);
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

function encode(state) {
  return new Map(Object.entries(state).map(([key, value]) => [key, JSON.stringify(value)]));
}

function diff(previous, next, state) {
  const set = {};
  const unset = [];
  for (const [key, value] of next)
    if (previous.get(key) !== value) set[key] = state[key] ?? null;
  for (const key of previous.keys()) if (!next.has(key)) unset.push(key);
  return Object.keys(set).length || unset.length ? { set, unset } : null;
}
