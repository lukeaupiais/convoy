import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPresence } from '../../apps/daemon/src/control-plane/presence.mjs';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

function fixture() {
  let clock = 1000;
  let changes = 0;
  const presence = createPresence({ now: () => clock, onChange: () => changes++, ttlMs: 45_000 });
  const sam = { userId: 'sam', displayName: 'Sam', projectId: 'alpha', target: { kind: 'ticket', id: 7 } };
  return { presence, sam, tick: (ms) => (clock += ms), changes: () => changes };
}

test('people see others on a ticket, never themselves, and only in projects they can see', (t) => {
  const { presence, sam } = fixture();
  t.after(() => presence.close());
  presence.set('tab-sam-1', sam);
  assert.deepEqual(presence.list(['alpha'], 'luke'), [
    { userId: 'sam', displayName: 'Sam', projectId: 'alpha', ticketId: 7, since: 1000 },
  ]);
  assert.deepEqual(presence.list(['alpha'], 'sam'), []);
  assert.deepEqual(presence.list(['beta'], 'luke'), []);
});

test('heartbeats keep presence quiet; only moves, edits and leaving notify', (t) => {
  const { presence, sam, tick, changes } = fixture();
  t.after(() => presence.close());
  presence.set('tab-sam-1', sam);
  tick(15_000);
  presence.set('tab-sam-1', sam);
  assert.equal(changes(), 1);
  assert.equal(presence.list(['alpha'], 'luke')[0].since, 1000, 'arrival time survives heartbeats');
  presence.set('tab-sam-1', { ...sam, editing: 'description' });
  presence.set('tab-sam-1', null);
  assert.equal(changes(), 3);
  assert.deepEqual(presence.list(['alpha'], 'luke'), []);
});

test('two tabs of one person show once, editing first; a silent tab lapses', (t) => {
  const { presence, sam, tick } = fixture();
  t.after(() => presence.close());
  presence.set('tab-sam-1', sam);
  presence.set('tab-sam-2', { ...sam, editing: 'description' });
  assert.deepEqual(presence.list(['alpha'], 'luke').map((entry) => entry.editing), ['description']);
  tick(46_000);
  assert.deepEqual(presence.list(['alpha'], 'luke'), []);
});

test('the runtime records presence only on tickets the person can read, and tells viewers', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-presence-'));
  const runtime = await createRuntime({ directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: false }) },
    generate: async function* () { throw new Error('Presence never runs an agent'); },
  });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  const act = (action, input) => runtime.command({ action, client: 'presence-test', ...input });
  const ticket = await act('createTicket', { projectId: 'agent-platform', title: 'Fix login', requestId: 'p1' });
  const changes = [];
  const unsubscribe = runtime.subscribe((change) => changes.push(change.type));
  t.after(unsubscribe);
  await act('setPresence', { ticketId: ticket.id });
  assert.ok(changes.includes('change'), 'viewers are told someone arrived');
  assert.deepEqual((await runtime.snapshot(undefined, 'presence-test')).presence, [], 'nobody sees themselves');
  await assert.rejects(act('setPresence', { ticketId: 999 }), /Not authorized/);
  await assert.rejects(act('setPresence', { ticketId: ticket.id, editing: 'title' }), /editing/);
});
