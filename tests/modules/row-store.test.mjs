import assert from 'node:assert/strict';
import test from 'node:test';
import { createRowStore } from '../../apps/daemon/src/adapters/persistence/row-store.mjs';

test('persistence failure stops later writes and reports fatal loss once', async () => {
  let commits = 0;
  let failures = 0;
  const error = new Error('database unavailable');
  const store = await createRowStore({
    load: async () => [],
    commit: async () => { if (++commits > 1) throw error; },
    close: async () => {},
  }, { sessions: {} }, undefined, () => { failures++; });
  store.data.sessions.chat = { id: 'chat' };
  await assert.rejects(store.save(), /database unavailable/);
  await assert.rejects(store.save(), /database unavailable/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(commits, 2);
  assert.equal(failures, 1);
});

test('versioned library items persist under distinct organization and revision keys', async () => {
  const rows = new Map();
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  };
  const fallback = { skills: [], capabilityProfiles: [], extensions: [] };
  const store = await createRowStore(driver, fallback);
  store.data.skills.push(
    { organizationId: 'personal', name: 'support', version: 1 },
    { organizationId: 'personal', name: 'support', version: 2 },
    { organizationId: 'other', name: 'support', version: 1 },
  );
  store.data.capabilityProfiles.push(
    { organizationId: 'personal', id: 'support', version: 1 },
    { organizationId: 'personal', id: 'support', version: 2 },
  );
  store.data.extensions.push(
    { organizationId: 'personal', id: 'support', revision: 'v1' },
    { organizationId: 'personal', id: 'support', revision: 'v2' },
  );
  await store.save();
  const reopened = await createRowStore(driver, fallback);
  assert.deepEqual(reopened.data, store.data);
});

test('each workflow schedule revision persists under its own key', async () => {
  const rows = new Map();
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  };
  const store = await createRowStore(driver, { workflowSchedules: [] });
  store.data.workflowSchedules.push(
    { id: 'hourly', revision: 1, enabled: false },
    { id: 'hourly', revision: 2, enabled: true },
  );
  await store.save();
  const reopened = await createRowStore(driver, { workflowSchedules: [] });
  assert.deepEqual(reopened.data, store.data);
});

test('tool policies persist under their organization, project and tool', async () => {
  const rows = new Map();
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  };
  const store = await createRowStore(driver, { toolPolicies: [] });
  store.data.toolPolicies.push(
    { organizationId: 'personal', toolId: 'convoy.read_file', enabled: false },
    { organizationId: 'personal', projectId: 'inventory', toolId: 'convoy.read_file', enabled: true },
    { organizationId: 'personal', toolId: 'convoy.create_ticket', enabled: false },
  );
  await store.save();
  const reopened = await createRowStore(driver, { toolPolicies: [] });
  assert.deepEqual(reopened.data, store.data);
});

test('audit records written once still persist as the history grows', async () => {
  const rows = new Map();
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  };
  const fallback = { securityAuditRecords: [] };
  const store = await createRowStore(driver, fallback);
  store.data.securityAuditRecords.push({ id: 'audit_1', sequence: 1 });
  await store.save();
  store.data.securityAuditRecords.push({ id: 'audit_2', sequence: 2 });
  await store.save();
  const reopened = await createRowStore(driver, fallback);
  assert.deepEqual(reopened.data, store.data);
});

test('a save writes only the audit records added since the last one', async () => {
  const rows = new Map();
  const commits = [];
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      commits.push({ changed: changed.map((row) => `${row.bucket}:${row.key}`), removed: removed.map((row) => `${row.bucket}:${row.key}`) });
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  };
  const fallback = { securityAuditRecords: [] };
  const store = await createRowStore(driver, fallback);
  store.data.securityAuditRecords.push({ id: 'a1', sequence: 1 }, { id: 'a2', sequence: 2 });
  await store.save();
  store.data.securityAuditRecords.push({ id: 'a3', sequence: 3 });
  await store.save();
  assert.deepEqual(commits.at(-1), { changed: ['securityAuditRecords:a3'], removed: [] });

  // After reopening, history already written is not written again.
  const reopened = await createRowStore(driver, fallback);
  assert.deepEqual(reopened.data, store.data);
  reopened.data.securityAuditRecords.push({ id: 'a4', sequence: 4 });
  await reopened.save();
  assert.deepEqual(commits.at(-1), { changed: ['securityAuditRecords:a4'], removed: [] });
  assert.equal(rows.get('securityAuditRecords:a4').position, 3);

  // A collection replaced rather than appended to is written whole, dropping what it lost.
  reopened.data.securityAuditRecords = [{ id: 'b1', sequence: 1 }];
  await reopened.save();
  assert.deepEqual(commits.at(-1).changed, ['securityAuditRecords:b1']);
  assert.deepEqual(commits.at(-1).removed.sort(), ['securityAuditRecords:a1', 'securityAuditRecords:a2', 'securityAuditRecords:a3', 'securityAuditRecords:a4']);
  assert.deepEqual((await createRowStore(driver, fallback)).data, reopened.data);
});

test('an audit record without a unique id stops the store', async () => {
  const store = await createRowStore({ load: async () => [], commit: async () => {}, close: async () => {} }, { securityAuditRecords: [] });
  store.data.securityAuditRecords.push({ id: 'a1' }, { id: 'a1' });
  await assert.rejects(store.save(), /unique item IDs/);
});

test('saves asked for while one is being written share the next write', async () => {
  const rows = new Map();
  const commits = [];
  let release;
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed) => {
      commits.push(changed.map((row) => row.key));
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
      if (commits.length === 2) await new Promise((resolve) => (release = resolve));
    },
    close: async () => {},
  };
  const store = await createRowStore(driver, { sessions: {} });
  store.data.sessions.a = { id: 'a' };
  const first = store.save();
  await new Promise((resolve) => setImmediate(resolve));
  // While the first write waits, three more saves are asked for.
  const later = ['b', 'c', 'd'].map((id) => {
    store.data.sessions[id] = { id };
    return store.save();
  });
  assert.equal(later[0], later[2]);
  release();
  await Promise.all([first, ...later]);
  assert.deepEqual(commits.slice(1), [['a'], ['b', 'c', 'd']]);
  assert.deepEqual((await createRowStore(driver, { sessions: {} })).data, store.data);
});

test('an audit-only save writes just the new records, with the collection’s marker first time', async () => {
  const rows = new Map();
  const commits = [];
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      commits.push(changed.map((row) => `${row.bucket}:${row.key}`));
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  };
  const store = await createRowStore(driver, { sessions: {} });
  // The audit log is created after startup, as the audit module does.
  store.data.securityAuditRecords = [{ id: 'a1' }];
  store.data.sessions.chat = { id: 'chat' };
  await store.saveAppended();
  assert.deepEqual(commits.at(-1).sort(), ['$meta:securityAuditRecords', 'securityAuditRecords:a1']);
  store.data.securityAuditRecords.push({ id: 'a2' });
  await store.saveAppended();
  assert.deepEqual(commits.at(-1), ['securityAuditRecords:a2']);
  // The session waits for a full save, which doesn't write the records again.
  await store.save();
  assert.deepEqual(commits.at(-1), ['sessions:chat']);
  assert.deepEqual((await createRowStore(driver, { sessions: {} })).data, store.data);
});

test('a slow full save is followed by a pause as long as it took, so requests still get answered', async () => {
  let clock = 0;
  const waits = [];
  let commits = 0;
  const store = await createRowStore({
    load: async () => [{ bucket: '$meta', key: 'sessions', position: 0, payload: JSON.stringify({ kind: 'map' }) }],
    // Each write "takes" 3 seconds of main-thread time.
    commit: async () => { commits++; clock += 3000; },
    close: async () => {},
  }, { sessions: {} }, undefined, () => {}, { now: () => clock, wait: async (ms) => { waits.push(ms); clock += ms; } });
  store.data.sessions.a = { id: 'a' };
  await store.save();
  assert.deepEqual(waits, [], 'the first save starts at once');
  store.data.sessions.b = { id: 'b' };
  await store.save();
  assert.deepEqual(waits, [3000], 'the next one waits as long as the last took');
  store.data.sessions.c = { id: 'c', big: 'x' };
  clock += 10000;
  await store.save();
  assert.deepEqual(waits, [3000], 'no wait once that time has passed');
  assert.equal(commits, 3);
});

test('a quick save is followed at once', async () => {
  let clock = 0;
  const waits = [];
  const store = await createRowStore({
    load: async () => [{ bucket: '$meta', key: 'sessions', position: 0, payload: JSON.stringify({ kind: 'map' }) }],
    commit: async () => { clock += 20; },
    close: async () => {},
  }, { sessions: {} }, undefined, () => {}, { now: () => clock, wait: async (ms) => { waits.push(ms); } });
  store.data.sessions.a = { id: 'a' };
  await store.save();
  store.data.sessions.b = { id: 'b' };
  await store.save();
  assert.deepEqual(waits, []);
});

test('a save rewrites only the sessions that changed, and checks the rest in turn', async () => {
  const commits = [];
  const driver = {
    load: async () => [],
    commit: async (changed) => { commits.push(changed.filter((row) => row.bucket === 'sessions').map((row) => row.key)); },
    close: async () => {},
  };
  const store = await createRowStore(driver, { sessions: {} });
  const stringified = [];
  const stringify = JSON.stringify;
  for (let index = 0; index < 20; index++) store.data.sessions[`s${index}`] = { id: `s${index}`, updatedAt: 0, events: [] };
  await store.save();
  JSON.stringify = (value, ...rest) => { if (value?.events) stringified.push(value.id); return stringify(value, ...rest); };
  try {
    const session = store.data.sessions.s5;
    session.events.push({ type: 'assistant' });
    session.updatedAt = 1;
    await store.save();
    assert.deepEqual(commits.at(-1), ['s5']);
    assert.ok(stringified.length <= 3, `only the changed session and the rotating share are serialized: ${stringified}`);
    // A change that bumps nothing is still written within the rotation.
    store.data.sessions.s7.events.push({ type: 'untracked' });
    for (let save = 0; save < 10; save++) await store.save();
    assert.ok(commits.flat().includes('s7'));
  } finally {
    JSON.stringify = stringify;
  }
});

test('closing the store writes every session change, tracked or not', async () => {
  const rows = new Map();
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  };
  const store = await createRowStore(driver, { sessions: {} });
  for (let index = 0; index < 20; index++) store.data.sessions[`s${index}`] = { id: `s${index}`, events: [] };
  await store.save();
  for (const session of Object.values(store.data.sessions)) session.events.push({ type: 'untracked' });
  await store.save();
  await store.close();
  const reopened = await createRowStore(driver, { sessions: {} });
  assert.deepEqual(reopened.data, store.data);
});

test('closing the store writes back an audit row that went missing from disk', async () => {
  const rows = new Map();
  const driver = {
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    keys: async (bucket) => [...rows.values()].filter((row) => row.bucket === bucket).map((row) => row.key),
    close: async () => {},
  };
  const fallback = { securityAuditRecords: [] };
  const store = await createRowStore(driver, fallback);
  store.data.securityAuditRecords.push({ id: 'a1', sequence: 1 }, { id: 'a2', sequence: 2 }, { id: 'a3', sequence: 3 });
  await store.saveAppended();
  rows.delete('securityAuditRecords:a2');
  store.data.securityAuditRecords.push({ id: 'a4', sequence: 4 });
  await store.saveAppended();
  assert.equal(rows.has('securityAuditRecords:a2'), false, 'an ordinary save trusts what it wrote');
  const warn = console.warn;
  const warnings = [];
  console.warn = (message) => warnings.push(message);
  try { await store.close(); } finally { console.warn = warn; }
  assert.equal(rows.get('securityAuditRecords:a2').position, 1);
  assert.match(warnings[0], /missing 1 append-only row/);
  assert.deepEqual((await createRowStore(driver, fallback)).data, store.data);
});

test('audit records load in sequence order even when lost records left repeated positions', async () => {
  const record = (sequence, position) => ({ bucket: 'securityAuditRecords', key: `audit_${sequence}`, position, payload: JSON.stringify({ id: `audit_${sequence}`, sequence }) });
  const store = await createRowStore({
    // Records 3 and 4 were lost; 5 and 6 kept the positions they had before, and 7 and 8 were
    // written later at the positions the shorter list gave them.
    load: async () => [
      { bucket: '$meta', key: 'securityAuditRecords', position: 0, payload: JSON.stringify({ kind: 'array' }) },
      record(1, 0), record(2, 1), record(5, 4), record(6, 5), record(7, 4), record(8, 5),
    ],
    commit: async () => {},
    close: async () => {},
  }, { securityAuditRecords: [] });
  assert.deepEqual(store.data.securityAuditRecords.map((item) => item.sequence), [1, 2, 5, 6, 7, 8]);
});
