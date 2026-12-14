import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilities } from '../../apps/daemon/src/modules/library/capabilities.mjs';

test("a plugin's tools are on in every chat until the chat turns them off", () => {
  const runner = { id: 'runner', capabilities: { tools: [] } };
  const plugin = {
    id: 'pl1',
    name: 'review',
    organizationId: 'personal',
    runnerId: 'runner',
    enabled: true,
    digest: 'd'.repeat(64),
    mcpTools: { review: { tools: [{ name: 'read', inputSchema: { type: 'object' } }] } },
  };
  const state = { sessions: {}, projects: [{ id: 'p' }], runners: [runner], plugins: [plugin] };
  const capabilities = createCapabilities({ state });
  const chat = { id: 'chat', projectId: 'p', runnerId: 'runner', workspace: { path: '/w' } };
  const tool = () => capabilities.preview(chat).tools.find((entry) => entry.name === 'review__read');

  assert.equal(tool().available, true, 'on by default');
  assert.deepEqual(capabilities.setConnector(chat, 'pl1', false), { pluginsOff: ['pl1'] });
  assert.equal(tool(), undefined);
  capabilities.setConnector(chat, 'pl1', true);
  assert.deepEqual(chat.pluginsOff, []);
  assert.equal(tool().available, true);
  assert.throws(() => capabilities.setConnector(chat, 'missing', false), /isn’t added/);
});
