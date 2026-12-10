import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

const options = (directory) => ({
  directory,
  models: [{ id: 'fixture' }],
  generate: async function* () {},
  provider: { id: 'fixture', name: 'Fixture', capabilities: [] },
  auth: { token: async () => 'fixture-token', status: async () => ({ connected: true }) },
  runners: { execute: async () => ({}), close: async () => {} },
  connectorOrigin: 'https://convoy.example.com',
});

const redirect = 'https://claude.ai/api/mcp/auth_callback';
const verifier = 'v'.repeat(50);

async function connect(runtime, userId, name) {
  const auth = runtime.connectorAuth;
  const { client_id } = await auth.registerClient({ client_name: name, redirect_uris: [redirect] });
  const back = await auth.approve(
    {
      response_type: 'code',
      client_id,
      redirect_uri: redirect,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    },
    { userId },
  );
  await auth.token({
    grant_type: 'authorization_code',
    code: back.searchParams.get('code'),
    client_id,
    redirect_uri: redirect,
    code_verifier: verifier,
  });
}

test('organization admins set AI app access and see and end members’ connected apps', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-ai-apps-'));
  let runtime = await createRuntime(options(directory));
  const local = { kind: 'user', userId: 'local' };
  const command = (action, input = {}, actor = local, client = 'local-admin') =>
    runtime.command({ action, client, ...input }, actor);
  const acme = await command('createOrganization', {
    slug: 'acme',
    displayName: 'Acme',
    kind: 'team',
  });
  await runtime.close();
  const statePath = join(directory, 'state.json');
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  const at = new Date().toISOString();
  state.identity.users.push({
    id: 'bob',
    displayName: 'Bob',
    state: 'active',
    revision: 1,
    createdAt: at,
    updatedAt: at,
  });
  await writeFile(statePath, JSON.stringify(state));
  runtime = await createRuntime(options(directory));
  t.after(() => runtime.close());

  const project = await command('saveProject', { organizationId: acme.id, name: 'Acme app' });
  await command('createMembership', {
    organizationId: acme.id,
    principal: { kind: 'user', userId: 'bob' },
    scope: { kind: 'organization', organizationId: acme.id },
    roles: ['member'],
  });
  assert.equal(runtime.aiAppAccess().has(project.id), false, 'shared organizations start off');
  const personalProject = [...runtime.aiAppAccess()].find(([, level]) => level === 'write');
  assert.ok(personalProject, 'the personal organization allows AI apps');

  assert.deepEqual(await command('setAiAppAccess', { organizationId: acme.id, access: 'read' }), {
    organizationId: acme.id,
    access: 'read',
  });
  assert.equal(runtime.aiAppAccess().get(project.id), 'read');
  const bob = { kind: 'user', userId: 'bob' };
  await assert.rejects(
    () =>
      command('setAiAppAccess', { organizationId: acme.id, access: 'write' }, bob, 'bob-client'),
    /authorized|permission/i,
  );

  await connect(runtime, 'local', 'Claude');
  await connect(runtime, 'bob', 'ChatGPT');
  await command('selectActiveContext', {
    context: { organizationId: acme.id, projectId: project.id },
  });
  const admin = (await runtime.snapshot(undefined, 'local-admin', local)).aiAppAdministration;
  assert.equal(admin.access, 'read');
  assert.deepEqual(admin.apps.map((app) => [app.name, app.userName]).sort(), [
    ['ChatGPT', 'Bob'],
    ['Claude', 'Local operator'],
  ]);
  const bobApp = admin.apps.find((app) => app.userId === 'bob');
  const localApp = admin.apps.find((app) => app.userId === 'local');
  await assert.rejects(
    () =>
      command(
        'disconnectConnectedApp',
        { id: localApp.id, organizationId: acme.id },
        bob,
        'bob-client',
      ),
    /Not authorized/,
  );
  await command('disconnectConnectedApp', { id: bobApp.id, organizationId: acme.id });
  assert.deepEqual(runtime.connectorAuth.connectedApps('bob'), []);

  const audit = await command('querySecurityAudit', { organizationId: acme.id, limit: 100 });
  const actions = audit.records.map((record) => record.action);
  assert.ok(actions.includes('aiApps.policy.update'));
  assert.ok(actions.includes('aiApps.disconnect'));
});
