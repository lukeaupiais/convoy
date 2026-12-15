/**
 * Compatibility boundary for the control plane's mutable state. Each keyed
 * collection member is committed independently inside one database transaction.
 * The next migration step can replace these rows with domain-specific queries
 * without changing the already durable database and import contract.
 */
const identity = (bucket, key) => JSON.stringify([bucket, key]);

function itemKey(name, item) {
  if (name === 'disabledTools') return item;
  // One policy per tool in each organization and project.
  if (name === 'toolPolicies') return JSON.stringify([item?.organizationId, item?.projectId ?? null, item?.toolId]);
  if (name === 'runtimeDefinitions') {
    if (!item?.id || !item.projectId || !Number.isInteger(item.version) || item.version < 1)
      throw new Error('Runtime definitions need valid project and revision identities.');
    return JSON.stringify([item.organizationId ?? 'personal', item.projectId, item.id, item.version]);
  }
  if (['skills', 'capabilityProfiles', 'extensions'].includes(name)) {
    const id = name === 'skills' ? item?.name : item?.id;
    const revision = name === 'extensions' ? item?.revision : item?.version;
    if (typeof id !== 'string' || !id ||
        (name === 'extensions' ? typeof revision !== 'string' || !revision : !Number.isInteger(revision) || revision < 1))
      throw new Error(`Persisted collection ${name} needs valid revision identities.`);
    return JSON.stringify([item.organizationId ?? 'personal', id, revision]);
  }
  if (name === 'workflows' && item?.version !== undefined) return `${item.id}@${item.version}`;
  // Each schedule save appends a revision with the same id.
  if (name === 'workflowSchedules' && item?.revision !== undefined) return `${item.id}@${item.revision}`;
  return item?.id;
}

// Append-only collections never change an item once written. A save writes only the items
// added since the last one, so its cost doesn't grow with the collection's history.
const appendOnly = new Set(['securityAuditRecords']);

function arrayRows(name, items, from = 0, seen = new Set()) {
  const rows = new Map();
  for (let position = from; position < items.length; position++) {
    const item = items[position];
    const key = itemKey(name, item);
    if ((typeof key !== 'string' && typeof key !== 'number') || seen.has(String(key)))
      throw new Error(`Persisted collection ${name} needs unique item IDs.`);
    seen.add(String(key));
    rows.set(identity(name, String(key)), { bucket: name, key: String(key), position, payload: JSON.stringify(item) });
  }
  return rows;
}

/**
 * The rows an append-only collection adds since `written`, the items and keys of the last
 * save, which it brings up to date. A collection that was rewritten rather than appended to
 * is written whole.
 */
function appendedRows(name, items, written) {
  const kept = items.length >= written.items.length && written.items.every((item, index) => items[index] === item);
  if (kept) {
    const rows = arrayRows(name, items, written.items.length, written.keys);
    for (let index = written.items.length; index < items.length; index++) written.items.push(items[index]);
    return { rows, removed: [] };
  }
  const rows = arrayRows(name, items);
  const keys = new Set([...rows.values()].map((row) => row.key));
  const removed = [...written.keys].filter((key) => !keys.has(key)).map((key) => ({ bucket: name, key }));
  written.items = items.slice();
  written.keys = keys;
  return { rows, removed };
}

// A session is the bulk of the state (transcripts, events) and most don't change between
// saves, so a save reuses a session's last payload while it is the same object with the same
// updatedAt and streamVersion, which every event and streamed update bumps. In case some
// change touches neither, each save also rewrites a rotating share of the sessions, so every
// session is checked within this many saves, and closing the store checks them all.
const SESSION_SWEEP_SAVES = 10;

function sessionPayloads() {
  const cache = new Map();
  let turn = 0;
  return {
    begin(checkAll = false) {
      const sweep = turn++ % SESSION_SWEEP_SAVES;
      let index = 0;
      const seen = new Set();
      return {
        payload(key, item) {
          seen.add(key);
          const cached = cache.get(key);
          const check = index++ % SESSION_SWEEP_SAVES === sweep || checkAll;
          if (!check && cached && cached.item === item && cached.updatedAt === item?.updatedAt && cached.streamVersion === item?.streamVersion)
            return cached.payload;
          const payload = JSON.stringify(item);
          cache.set(key, { item, updatedAt: item?.updatedAt, streamVersion: item?.streamVersion, payload });
          return payload;
        },
        end() {
          for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
        },
      };
    },
  };
}

function flatten(data, sessions = { payload: (key, item) => JSON.stringify(item), end() {} }) {
  const rows = new Map();
  for (const [name, value] of Object.entries(data)) {
    if (Array.isArray(value) && appendOnly.has(name)) {
      rows.set(identity('$meta', name), { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'array' }) });
    } else if (Array.isArray(value)) {
      rows.set(identity('$meta', name), { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'array' }) });
      for (const [key, row] of arrayRows(name, value)) rows.set(key, row);
    } else if (name === 'sessions' && value && typeof value === 'object') {
      rows.set(identity('$meta', name), { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'map' }) });
      for (const [key, item] of Object.entries(value))
        rows.set(identity(name, key), { bucket: name, key, position: 0, payload: sessions.payload(key, item) });
    } else {
      rows.set(identity('$meta', name), { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'value', value }) });
    }
  }
  sessions.end();
  return rows;
}

function inflate(rows, fallback) {
  if (!rows.length) return structuredClone(fallback);
  const data = {};
  const collections = new Map();
  for (const row of rows) {
    if (row.bucket !== '$meta') {
      const items = collections.get(row.bucket) ?? [];
      items.push(row);
      collections.set(row.bucket, items);
      continue;
    }
    const marker = JSON.parse(row.payload);
    if (marker.kind === 'array') data[row.key] = [];
    else if (marker.kind === 'map') data[row.key] = {};
    else if (marker.kind === 'value') data[row.key] = marker.value;
    else throw new Error(`Unknown persisted state shape: ${row.key}`);
  }
  for (const [name, items] of collections) {
    if (!Object.hasOwn(data, name)) throw new Error(`Persisted collection ${name} has no shape marker.`);
    if (Array.isArray(data[name])) {
      items.sort((a, b) => a.position - b.position);
      data[name] = items.map((item) => JSON.parse(item.payload));
      // The audit chain is ordered by sequence. Once records were lost, later rows were written at
      // positions that repeat earlier ones, so position alone no longer gives the chain's order.
      if (name === 'securityAuditRecords') data[name].sort((a, b) => a.sequence - b.sequence);
    } else {
      for (const item of items) data[name][item.key] = JSON.parse(item.payload);
    }
  }
  return data;
}

// A full save serializes the whole state on the main thread, which can take seconds once the
// state is large. After one, the next waits as long as that one took (at most this long), so
// saving never takes more than about half of the main thread's time and requests still get answered.
// A quick save is followed at once, as before.
const MAX_SAVE_GAP_MS = 5000;
const RESTORE_APPENDED_MS = 10 * 60 * 1000;
const SLOW_SAVE_MS = 100;

export async function createRowStore(driver, fallback, legacyState, onFatal = () => {}, { now = () => performance.now(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const stored = await driver.load();
  const data = stored.length ? inflate(stored, fallback) : legacyState ?? structuredClone(fallback);
  const isAppended = (row) => appendOnly.has(row.bucket);
  let previous = new Map(stored.filter((row) => !isAppended(row)).map((row) => [identity(row.bucket, row.key), row]));
  // What each append-only collection held at the last save, by item and key.
  const written = new Map();
  for (const name of appendOnly) {
    const keys = new Set(stored.filter((row) => row.bucket === name).map((row) => row.key));
    written.set(name, { items: Array.isArray(data[name]) && stored.length ? data[name].slice() : [], keys });
  }
  const sessions = sessionPayloads();
  const flattenAll = (checkAll) => flatten(data, sessions.begin(checkAll));
  let queue = Promise.resolve();
  let pending;
  // When the last full save may be followed by the next one.
  let nextSaveAt = 0;
  let pendingAppend;
  let failure;
  const fail = (error) => {
    if (!failure) {
      failure = error;
      void Promise.resolve().then(() => onFatal(error)).catch(() => {});
    }
  };
  async function commit(rows, appended = { rows: [], removed: [] }) {
    const changed = appended.rows;
    const removed = appended.removed;
    for (const [key, row] of rows)
      if (previous.get(key)?.payload !== row.payload || previous.get(key)?.position !== row.position)
        changed.push(row);
    for (const [key, row] of previous)
      if (!rows.has(key)) removed.push(row);
    if (changed.length || removed.length) await driver.commit(changed, removed);
    previous = rows;
  }
  // Rows for the items appended since the last save; a failed save stops the store, so the
  // collection's last save is recorded as soon as its rows are made.
  function append() {
    const result = { rows: [], removed: [] };
    for (const name of appendOnly) {
      if (!Array.isArray(data[name])) continue;
      const { rows, removed } = appendedRows(name, data[name], written.get(name));
      for (const row of rows.values()) result.rows.push(row);
      for (const row of removed) result.removed.push(row);
    }
    return result;
  }
  if (!stored.length) await commit(flattenAll(true), append());
  // Writes any append-only item held in memory whose row is not on disk. A lost audit row
  // breaks the chain the daemon verifies when it starts, so this runs every few minutes and
  // before the store closes, while the record is still in memory.
  async function restoreAppended() {
    if (!driver.keys) return;
    const rows = [];
    for (const name of appendOnly) {
      if (!Array.isArray(data[name])) continue;
      const onDisk = new Set(await driver.keys(name));
      data[name].forEach((item, position) => {
        const key = String(itemKey(name, item));
        if (!onDisk.has(key)) rows.push({ bucket: name, key, position, payload: JSON.stringify(item) });
      });
    }
    if (!rows.length) return;
    console.warn(`Persisted state was missing ${rows.length} append-only row(s); they were written again.`);
    await driver.commit(rows, []);
  }
  const restoreTimer = setInterval(() => {
    if (failure) return;
    queue = queue.catch(() => {}).then(restoreAppended).catch((error) => { fail(error); });
  }, RESTORE_APPENDED_MS);
  restoreTimer.unref?.();
  return {
    data,
    // Saves asked for while another is being written share one write, made once that one is
    // done, of the state as it is then: it holds every change made before those saves were asked.
    save() {
      if (failure) return Promise.reject(failure);
      if (pending) return pending;
      const next = queue
        .then(async () => {
          const gap = nextSaveAt - now();
          if (gap > 0) await wait(gap);
          pending = undefined;
          if (failure) throw failure;
          const started = now();
          await commit(flattenAll(), append());
          const took = now() - started;
          nextSaveAt = took >= SLOW_SAVE_MS ? now() + Math.min(took, MAX_SAVE_GAP_MS) : 0;
        })
        .catch((error) => { fail(error); throw error; });
      pending = next;
      queue = next;
      return next;
    },
    /**
     * Writes only what append-only collections (the audit log) added, without serializing the
     * rest of the state: for a change that touched nothing else. A full save already waiting
     * covers it.
     */
    saveAppended() {
      if (failure) return Promise.reject(failure);
      if (pending) return pending;
      if (pendingAppend) return pendingAppend;
      const next = queue
        .then(() => {
          pendingAppend = undefined;
          if (failure) throw failure;
          const appended = append();
          // A collection's first rows need its shape marker, which a full save would write.
          for (const name of appendOnly) {
            const key = identity('$meta', name);
            if (!Array.isArray(data[name]) || previous.has(key)) continue;
            const row = { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'array' }) };
            appended.rows.push(row);
            previous.set(key, row);
          }
          if (appended.rows.length || appended.removed.length)
            return driver.commit(appended.rows, appended.removed);
        })
        .catch((error) => { fail(error); throw error; });
      pendingAppend = next;
      queue = next;
      return next;
    },
    async close() {
      clearInterval(restoreTimer);
      await queue;
      // A last save that checks every session, for any change the rotating check hasn't reached.
      if (!failure) {
        await commit(flattenAll(true), append());
        await restoreAppended();
      }
      await driver.close();
    },
  };
}
