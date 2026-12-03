import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWork } from '../../apps/daemon/src/modules/work/work.mjs';
import { createSecretSealer } from '../../apps/daemon/src/adapters/auth/secret-sealer.mjs';

const execution = {
  legacyTicketSeeds: () => [],
  reservedTicketIds: () => [],
  migratedStatus: () => undefined,
  assertEditable: () => {},
  isBusy: () => false,
  syncTicket: () => {},
  projection: () => ({ workflow: null }),
};
const luke = { kind: 'user', userId: 'luke' };

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-secrets-'));
  const state = {
    projects: [
      { id: 'alpha', name: 'Alpha', description: '', revision: 1, placement: { mode: 'none' } },
      { id: 'beta', name: 'Beta', description: '', revision: 1, placement: { mode: 'none' } },
    ],
    environments: [{ id: 'build' }, { id: 'laptop' }],
    tickets: [],
    sessions: {},
  };
  const work = createWork({
    state,
    save: async () => {},
    execution,
    sealer: await createSecretSealer(directory),
  });
  const run = (command) => work.command(command, { principal: luke });
  return { state, work, run, directory };
}

test('secret values are sealed at rest and never in snapshots', async () => {
  const { state, work, run, directory } = await fixture();
  const saved = await run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'STRIPE_KEY', value: 'sk_live_123' });
  assert.equal(saved.name, 'STRIPE_KEY');
  assert.equal('sealed' in saved, false);
  assert.deepEqual(saved.updatedBy, { kind: 'user', id: 'luke' });
  assert.doesNotMatch(JSON.stringify(state), /sk_live_123/);
  assert.doesNotMatch(JSON.stringify(work.snapshot({ principal: luke })), /sk_live_123|ciphertext/);
  assert.equal((await stat(join(directory, 'project-secrets.key'))).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(join(directory, 'project-secrets.key'), 'utf8'), /sk_live_123/);
  assert.deepEqual(work.secrets.forRun({ projectId: 'alpha', environmentId: 'build' }), { STRIPE_KEY: 'sk_live_123' });
  assert.deepEqual(work.secrets.forRun({ projectId: 'beta', environmentId: 'build' }), {});
});

test('a secret limited to some environments reaches only those', async () => {
  const { work, run } = await fixture();
  await run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'DEPLOY_TOKEN', value: 't', environmentIds: ['build'] });
  assert.deepEqual(work.secrets.forRun({ projectId: 'alpha', environmentId: 'build' }), { DEPLOY_TOKEN: 't' });
  assert.deepEqual(work.secrets.forRun({ projectId: 'alpha', environmentId: 'laptop' }), {});
  await assert.rejects(
    run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'X', value: 'v', environmentIds: ['gone'] }),
    /Environment not found/,
  );
});

test('replacing, changing environments and deleting', async () => {
  const { work, run } = await fixture();
  const first = await run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'API_KEY', value: 'one' });
  const replaced = await run({ action: 'saveProjectSecret', id: first.id, revision: 1, value: 'two' });
  assert.equal(replaced.revision, 2);
  assert.deepEqual(work.secrets.forRun({ projectId: 'alpha', environmentId: 'build' }), { API_KEY: 'two' });
  // Changing only the environments keeps the value.
  await run({ action: 'saveProjectSecret', id: first.id, revision: 2, environmentIds: ['laptop'] });
  assert.deepEqual(work.secrets.forRun({ projectId: 'alpha', environmentId: 'laptop' }), { API_KEY: 'two' });
  await assert.rejects(run({ action: 'saveProjectSecret', id: first.id, revision: 1, value: 'x' }), /changed somewhere else/);
  await run({ action: 'deleteProjectSecret', id: first.id });
  assert.deepEqual(work.secrets.forRun({ projectId: 'alpha', environmentId: 'laptop' }), {});
});

test('names are checked', async () => {
  const { run } = await fixture();
  await run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'API_KEY', value: 'v' });
  await assert.rejects(run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'API_KEY', value: 'v' }), /already has/);
  await assert.rejects(run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'my-key', value: 'v' }), /letters, numbers/);
  await assert.rejects(run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'PATH', value: 'v' }), /reserved/);
  await assert.rejects(run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'CONVOY_X', value: 'v' }), /reserved/);
  await assert.rejects(run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'EMPTY' }), /Enter a value/);
});

test('a sealed value cannot be moved to another secret', async () => {
  const { state, work, run } = await fixture();
  const a = await run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'A', value: 'secret-a' });
  await run({ action: 'saveProjectSecret', projectId: 'alpha', name: 'B', value: 'b' });
  const [stored, other] = state.projectSecrets;
  assert.equal(stored.id, a.id);
  other.sealed = stored.sealed;
  assert.throws(() => work.secrets.forRun({ projectId: 'alpha', environmentId: 'build' }));
});
