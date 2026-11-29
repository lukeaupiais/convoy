import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

test('a ticket that has never run can be opened without a session', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-ticket-snapshot-'));
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: false }) },
    generate: async function* () {
      throw new Error('Opening a ticket must never generate');
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = 'ticket-snapshot-test';
  const ticket = await runtime.command({
    action: 'createTicket',
    client,
    requestId: 'never-run',
    title: 'Never run',
    projectId: 'agent-platform',
  });
  const snapshot = await runtime.snapshot(String(ticket.id), client);
  assert.deepEqual(snapshot.sessions, []);
  assert.ok(snapshot.tickets.some((value) => String(value.id) === String(ticket.id)));
  await assert.rejects(runtime.snapshot('999999', client));
});
