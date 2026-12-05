import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExecution } from '../../apps/daemon/src/modules/execution/index.mjs';
import { createChatAccess } from '../../apps/daemon/src/control-plane/chat-access.mjs';

function fixture(answer = { decision: 'allow_chat', breadth: 'site' }) {
  const project = { id: 'project', revision: 1, placement: { mode: 'none' }, executionProfile: 'ask' };
  const runner = {
    id: 'runner',
    name: 'Laptop',
    accessMode: 'contained',
    capabilities: { enforcement: { isolation: ['workspace'], network: ['none'], failClosed: true }, sandboxNetwork: ['host', 'allowlist'] },
  };
  const state = { sessions: {}, runners: [runner], projects: [project], tickets: [] };
  const catalog = { project: () => project, ticket: () => undefined, assertEditable: () => {} };
  const execution = createExecution({
    state,
    catalog,
    workExecution: { hasFixedWork: () => false, clearPlacement: () => {} },
    save: async () => {},
  });
  const events = [];
  const asked = [];
  const chatAccess = createChatAccess({
    state,
    catalog,
    policy: execution.policy,
    agentTurns: { requestAccess: async (_s, _call, access) => (asked.push(access), answer) },
    event: (_s, type, data) => events.push({ type, ...data }),
    save: async () => {},
  });
  const session = { id: 'chat', projectId: project.id, runnerId: runner.id, workspace: { path: '/w' } };
  session.executionGrant = execution.policy.resolve(session, runner);
  session.assignment = { token: 't', policyDigest: session.executionGrant.digest };
  const request = (args) => chatAccess.request(session, { id: 'call', name: 'request_access', arguments: args });
  return { project, runner, session, execution, chatAccess, events, asked, request };
}

test('an approved site request widens only this chat and issues its grant again', async () => {
  const f = fixture();
  const before = f.session.assignment.policyDigest;
  const result = await f.request({ reason: 'Install packages', internet: 'sites', site: 'registry.npmjs.org' });
  assert.equal(result.granted, true);
  assert.equal(f.asked[0].site, 'registry.npmjs.org');
  assert.equal(f.asked[0].allSites, true);
  assert.deepEqual(f.session.executionGrant.envelope.network, { mode: 'allowlist', allowedDomains: ['registry.npmjs.org'] });
  assert.notEqual(f.session.assignment.policyDigest, before);
  assert.equal(f.session.assignment.policyDigest, f.session.executionGrant.digest);
  assert.equal(f.project.executionProfile, 'ask', 'the project default is unchanged');
  assert.deepEqual(await f.request({ reason: 'Again', internet: 'sites', site: 'registry.npmjs.org' }), {
    granted: true,
    access: { files: 'edit', internet: 'sites', approvals: 'ask' },
    note: 'You already have this access.',
  });
});

test('all sites, always for the project, raises the project default', async () => {
  const f = fixture({ decision: 'allow_always', breadth: 'all' });
  await f.request({ reason: 'Fetch docs', internet: 'sites', site: 'docs.example.com' });
  assert.equal(f.session.executionGrant.envelope.network.mode, 'host');
  assert.equal(f.project.executionProfile, 'edit/on/ask');
});

test('allow once goes back after the next command', async () => {
  const f = fixture({ decision: 'allow_once', breadth: 'site' });
  await f.request({ reason: 'One install', internet: 'on' });
  assert.equal(f.session.executionGrant.envelope.network.mode, 'host');
  await f.chatAccess.afterCommand(f.session);
  assert.equal(f.session.executionGrant.envelope.network.mode, 'none');
  assert.equal(f.events.at(-1).scope, 'restored');
});

test('requests above the project limit are refused without asking, denials are reported', async () => {
  const f = fixture({ decision: 'deny' });
  f.project.agentAccessLimit = { files: 'edit', internet: 'off', approvals: 'auto' };
  assert.match((await f.request({ reason: 'x', internet: 'on' })).reason, /above this project’s limit/);
  assert.equal(f.asked.length, 0);
  assert.match((await f.request({ reason: 'x', approvals: 'auto' })).reason, /denied/);
});

test('the composer sets the chat within the limit, and a runner without sandbox internet keeps the old grant', async () => {
  const f = fixture();
  await f.chatAccess.set(f.session, { access: { files: 'edit', internet: 'on', approvals: 'auto' } });
  assert.equal(f.session.executionGrant.profileId, 'edit/on/auto');
  f.runner.capabilities.sandboxNetwork = [];
  await assert.rejects(f.chatAccess.set(f.session, { access: { files: 'edit', internet: 'sites', approvals: 'auto' } }), /can’t give that access/);
  assert.equal(f.session.executionGrant.profileId, 'edit/on/auto');
  assert.equal(f.session.executionProfile, 'edit/on/auto');
});
