// Pushes the runtime read model to a browser instead of having it poll.
// The first frame is the full snapshot; later frames carry only the top-level
// keys whose value changed. Losing the connection never affects execution.
const coalesceMs = 100;
const refreshMs = 15000;

export async function runtimeLive(req, res, runtime, { id, view, client, principal }) {
  const read = () => runtime.snapshot(id, client, principal, view ? { view } : {});
  let current;
  try {
    current = await read();
  } catch {
    return false;
  }
  if (req.destroyed || res.destroyed) return true;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  let sent = encode(current);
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
      // A slow socket only needs the newest state; signals keep their order.
      if (type === 'patch') stale = true;
      else queued.push([type, data]);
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
  write('snapshot', current);

  async function refresh() {
    timer = undefined;
    if (closed) return;
    if (reading) {
      dirty = true;
      return;
    }
    reading = true;
    try {
      current = await read();
      const next = encode(current);
      const patch = diff(sent, next, current);
      if (patch) {
        if (blocked) stale = true;
        else {
          sent = next;
          write('patch', patch);
        }
      }
    } catch {
      res.destroy();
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
    projectId === undefined || (current.projects ?? []).some((project) => project.id === projectId);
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
