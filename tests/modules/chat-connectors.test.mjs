import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilities } from '../../apps/daemon/src/modules/library/capabilities.mjs';

const manifest = (revision) => ({
  id: 'review-mcp',
  kind: 'mcp',
  revision,
  execution: { location: 'runner', adapter: 'mcp-stdio' },
  tools: [
    {
      id: 'review.read',
      name: 'review_read',
      description: 'Read a document.',
      approval: 'ask',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
  ],
});

test('a connector turned on in a chat exposes its tools there, pinned to the latest revision', () => {
  const runner = { id: 'runner', capabilities: { tools: [], extensionAdapters: ['mcp-stdio'] } };
  const state = { sessions: {}, projects: [{ id: 'p' }], runners: [runner] };
  const capabilities = createCapabilities({ state });
  capabilities.command({ action: 'publishExtension', manifest: manifest('one'), trusted: true });
  const latest = capabilities.command({
    action: 'publishExtension',
    manifest: manifest('two'),
    trusted: true,
  });
  const chat = { id: 'chat', projectId: 'p', runnerId: 'runner', workspace: { path: '/w' } };
  const tool = () => capabilities.preview(chat).tools.find((entry) => entry.name === 'review_read');

  assert.equal(tool(), undefined, 'off until turned on');
  capabilities.setConnector(chat, 'review-mcp', true);
  assert.deepEqual(chat.connectors, [{ id: 'review-mcp', revision: 'two', hash: latest.hash }]);
  assert.equal(tool().available, true);

  capabilities.setConnector(chat, 'review-mcp', false);
  assert.equal(tool(), undefined);
  assert.throws(() => capabilities.setConnector(chat, 'missing', true), /isn’t added/);
});
