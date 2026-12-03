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

// Append-only collections never change an item once written, so each item is serialized once.
const appendOnly = new Set(['securityAuditRecords']);
const serialized = new WeakMap();
function payload(name, item) {
  if (!appendOnly.has(name) || !item || typeof item !== 'object') return JSON.stringify(item);
  let value = serialized.get(item);
  if (value === undefined) serialized.set(item, (value = JSON.stringify(item)));
  return value;
}

function flatten(data) {
  const rows = new Map();
  for (const [name, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      rows.set(identity('$meta', name), { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'array' }) });
      const seen = new Set();
      for (let position = 0; position < value.length; position++) {
        const item = value[position];
        const key = itemKey(name, item);
        if ((typeof key !== 'string' && typeof key !== 'number') || seen.has(String(key)))
          throw new Error(`Persisted collection ${name} needs unique item IDs.`);
        seen.add(String(key));
        rows.set(identity(name, String(key)), { bucket: name, key: String(key), position, payload: payload(name, item) });
      }
    } else if (name === 'sessions' && value && typeof value === 'object') {
      rows.set(identity('$meta', name), { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'map' }) });
      for (const [key, item] of Object.entries(value))
        rows.set(identity(name, key), { bucket: name, key, position: 0, payload: JSON.stringify(item) });
    } else {
      rows.set(identity('$meta', name), { bucket: '$meta', key: name, position: 0, payload: JSON.stringify({ kind: 'value', value }) });
    }
  }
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
    } else {
      for (const item of items) data[name][item.key] = JSON.parse(item.payload);
    }
  }
  return data;
}

export async function createRowStore(driver, fallback, legacyState, onFatal = () => {}) {
  const stored = await driver.load();
  const data = stored.length ? inflate(stored, fallback) : legacyState ?? structuredClone(fallback);
  let previous = new Map(stored.map((row) => [identity(row.bucket, row.key), row]));
  let queue = Promise.resolve();
  let failure;
  const fail = (error) => {
    if (!failure) {
      failure = error;
      void Promise.resolve().then(() => onFatal(error)).catch(() => {});
    }
  };
  async function commit(rows) {
    const changed = [];
    const removed = [];
    for (const [key, row] of rows)
      if (previous.get(key)?.payload !== row.payload || previous.get(key)?.position !== row.position)
        changed.push(row);
    for (const [key, row] of previous)
      if (!rows.has(key)) removed.push(row);
    if (changed.length || removed.length) await driver.commit(changed, removed);
    previous = rows;
  }
  if (!stored.length) await commit(flatten(data));
  return {
    data,
    save() {
      if (failure) return Promise.reject(failure);
      let rows;
      try { rows = flatten(data); }
      catch (error) { fail(error); return Promise.reject(error); }
      const next = queue.then(() => commit(rows)).catch((error) => { fail(error); throw error; });
      queue = next;
      return next;
    },
    async close() {
      await queue;
      await driver.close();
    },
  };
}
