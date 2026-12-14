import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPluginCoordinator } from '../../apps/daemon/src/control-plane/plugins.mjs';

function setup() {
  const digest = 'd'.repeat(64);
  const calls = [];
  const plugin = {
    id: 'pl1', name: 'linear', displayName: 'Linear', organizationId: 'personal', runnerId: 'r1', enabled: true, digest,
    mcpTools: { linear: { tools: [
      { name: 'list_issues', annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: 'ui://linear/list' } } },
      { name: 'assign', _meta: { ui: { visibility: ['app'] } } },
      { name: 'delete_all', _meta: { ui: { visibility: ['model'] } } },
    ] } },
  };
  const state = { plugins: [plugin], runners: [{ id: 'r1', enabled: true, organizationId: 'personal' }], projects: [{ id: 'p', organizationId: 'personal' }], tickets: [{ id: 7, projectId: 'p', title: 'Webhooks', status: 'Todo', priority: 'High' }] };
  const runners = {
    pluginStore: async (_runner, request) => {
      calls.push(request);
      if (request.operation === 'resource') return { contents: [{ uri: request.uri, mimeType: 'text/html;profile=mcp-app', text: '<p>list</p>', _meta: { ui: { csp: { connectDomains: ['https://api.linear.app'] }, prefersBorder: true } } }] };
      return { content: [{ type: 'text', text: 'ok' }] };
    },
  };
  const coordinator = createPluginCoordinator({ state, runners, authorize: async () => ({}), audit: async () => {}, save: async () => {}, skills: {} });
  const extension = { id: 'linear', revision: digest, hash: digest, adapter: 'plugin-mcp', server: 'linear', tool: 'list_issues', pluginId: 'pl1', widget: 'ui://linear/list' };
  const session = { runnerId: 'r1', workspace: { path: '/work' }, events: [
    { type: 'tool_requested', callId: 'c1', tool: 'linear__list_issues', args: { team: 'ENG' } },
    { type: 'tool_result', callId: 'c1', tool: 'linear__list_issues', output: { content: [] }, isError: false, extension },
    { type: 'tool_result', callId: 'c2', tool: 'read_file', output: {} },
  ] };
  return { coordinator, session, calls, plugin };
}

test("a widget opens with its page, CSP, arguments and result from the plugin's own server", async () => {
  const { coordinator, session, calls } = setup();
  const widget = await coordinator.openWidget(session, 'c1');
  assert.equal(widget.html, '<p>list</p>');
  assert.deepEqual(widget.csp, { connectDomains: ['https://api.linear.app'] });
  assert.deepEqual(widget.arguments, { team: 'ENG' });
  assert.equal(widget.plugin, 'Linear');
  assert.equal(widget.prefersBorder, true);
  assert.deepEqual(calls[0], { operation: 'resource', name: 'linear', digest: 'd'.repeat(64), server: 'linear', uri: 'ui://linear/list', as: { pluginId: 'pl1', principal: undefined } });
  await assert.rejects(coordinator.openWidget(session, 'c2'), /no widget/);
});

test('a widget runs read-only tools, asks for the rest, and never reaches model-only tools', async () => {
  const { coordinator, session, calls, plugin } = setup();
  await coordinator.widgetCall(session, { callId: 'c1', name: 'list_issues', arguments: {} });
  assert.equal(calls.at(-1).workingDirectory, '/work');
  await assert.rejects(coordinator.widgetCall(session, { callId: 'c1', name: 'assign', arguments: {} }), /Confirm/);
  await coordinator.widgetCall(session, { callId: 'c1', name: 'assign', arguments: { id: 1 }, confirmed: true });
  assert.deepEqual(calls.at(-1).args, { id: 1 });
  await assert.rejects(coordinator.widgetCall(session, { callId: 'c1', name: 'delete_all', confirmed: true }), /isn’t available to widgets/);
  await assert.rejects(coordinator.widgetCall(session, { callId: 'c1', name: 'nope' }), /doesn’t have/);
  plugin.enabled = false;
  await assert.rejects(coordinator.openWidget(session, 'c1'), /turned off/);
});

const ticketArgs = { ticket: { id: 7, title: 'Webhooks', status: 'Todo', priority: 'High', projectId: 'p', description: '' } };

test("a plugin's ticket panel runs its tool with the ticket and opens the tool's widget", async () => {
  const { coordinator, calls, plugin } = setup();
  plugin.surfaces = { ticket: { server: 'linear', tool: 'list_issues', title: 'Linear' } };
  const target = { place: 'ticket', organizationId: 'personal', args: ticketArgs };
  const widget = await coordinator.openSurface({ pluginId: 'pl1', ticketId: 7 }, target);
  assert.deepEqual(calls[0], { operation: 'call', name: 'linear', digest: 'd'.repeat(64), server: 'linear', tool: 'list_issues', args: ticketArgs, as: { pluginId: 'pl1', principal: undefined } });
  assert.equal(calls[1].operation, 'resource');
  assert.equal(widget.html, '<p>list</p>');
  await assert.rejects(coordinator.surfaceCall({ pluginId: 'pl1', ticketId: 7, name: 'assign' }, target), /Confirm/);
  await coordinator.surfaceCall({ pluginId: 'pl1', ticketId: 7, name: 'assign', confirmed: true }, target);
  await assert.rejects(coordinator.openSurface({ pluginId: 'pl1', ticketId: 7 }, { ...target, organizationId: 'acme' }), /no ticket panel/);
  delete plugin.surfaces;
  await assert.rejects(coordinator.openSurface({ pluginId: 'pl1', ticketId: 7 }, target), /no ticket panel/);
});

test("a plugin's run panel is separate from its ticket panel", async () => {
  const { coordinator, calls, plugin } = setup();
  plugin.surfaces = { run: { server: 'linear', tool: 'list_issues', title: 'Deploys' } };
  const args = { run: { id: 'wr1', projectId: 'p', workflow: 'Release', status: 'running', step: { id: 'n1', name: 'Deploy', kind: 'agent' } } };
  const widget = await coordinator.openSurface({ pluginId: 'pl1', workflowRunId: 'wr1' }, { place: 'run', organizationId: 'personal', args });
  assert.deepEqual(calls[0].args, args);
  assert.deepEqual(widget.arguments, args);
  await assert.rejects(coordinator.openSurface({ pluginId: 'pl1', ticketId: 7 }, { place: 'ticket', organizationId: 'personal', args: ticketArgs }), /no ticket panel/);
});
