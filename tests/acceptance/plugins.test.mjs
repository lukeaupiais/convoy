import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { pluginStore, skillFiles, watchSkillRoots } from '../../packages/runner/src/index.mjs';

async function fixture(t, generate = async function* () {}) {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-plugins-'));
  const repository = join(directory, 'repository'), store = join(directory, 'store'), plugin = join(directory, 'hookify');
  await mkdir(repository);
  const files = {
    '.claude-plugin/plugin.json': JSON.stringify({ name: 'hookify', version: '0.1.1', description: 'Hooks from rules' }),
    'skills/writing-rules/SKILL.md': '---\nname: writing-rules\ndescription: Rules\n---\nWrite rules.',
    'commands/hookify.md': 'Make a hook',
    'hooks/hooks.json': JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'true' }] }] } }),
    '.lsp.json': '{}',
    '.mcp.json': JSON.stringify({ mcpServers: { rules: { command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/server.cjs'] } } }),
    'server.cjs': "require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => { const { id, method } = JSON.parse(line); if (id === undefined) return; const result = method === 'tools/list' ? { tools: [{ name: 'list_rules', inputSchema: { type: 'object' } }] } : {}; process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n'); });",
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(plugin, path)), { recursive: true });
    await writeFile(join(plugin, path), content);
  }
  const seen = [];
  const runners = {
    pluginStore: async (_runner, request, signal) => {
      seen.push(request);
      return pluginStore({ ...request, sandboxed: false }, signal, store);
    },
    executionIdentity: async () => `uid:${userInfo().uid}`,
    skillFiles: async (_runner, request, signal) => skillFiles(request, signal),
    watchSkillRoots: (_runner, roots, callback) => watchSkillRoots(roots, callback),
    close: async () => {},
    execute: async (_runner, request) => {
      if (request.action === 'probe') return { repository, tools: ['read_file'], shell: false, executionIdentity: `uid:${userInfo().uid}` };
      if (request.action === 'diff') return { digest: 'unchanged' };
      throw new Error(`Unexpected execution ${request.action}`);
    },
  };
  const runtime = await createRuntime({ directory: join(directory, 'state'), runners, models: [{ id: 'test-model' }], auth: { token: async () => 'token', status: async () => ({ connected: true }) }, generate });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  const act = (action, args = {}) => runtime.command({ action, client: 'plugins-test-client', ...args });
  await act('registerRunner', { name: 'Plugin host', repository, kind: 'local' });
  const runner = (await runtime.snapshot()).runners[0];
  const project = (await runtime.snapshot()).projects[0];
  return { act, runner, project, plugin, store, runtime, seen, snapshot: () => runtime.snapshot() };
}

test('a plugin is inspected, installed, pinned, turned off and removed', async (t) => {
  const f = await fixture(t);
  const source = { kind: 'path', path: f.plugin };
  const preview = await f.act('inspectPlugin', { runnerId: f.runner.id, source });
  assert.deepEqual({ name: preview.name, format: preview.format, skills: preview.skills, commands: preview.commands, hooks: preview.hooks, skipped: preview.skipped },
    { name: 'hookify', format: 'claude', skills: ['writing-rules'], commands: ['hookify'], hooks: ['PreToolUse'], skipped: [] });
  await assert.rejects(readdir(f.store), /ENOENT/);
  await assert.rejects(f.act('installPlugin', { runnerId: f.runner.id, source, trusted: false }), /trust this plugin/);
  const installed = await f.act('installPlugin', { runnerId: f.runner.id, source, trusted: true });
  assert.equal(installed.enabled, true);
  assert.equal(installed.path, join(f.store, 'hookify', installed.digest));
  // Its MCP server's tools are listed once, at install.
  assert.deepEqual(installed.mcpTools.rules.tools.map((tool) => tool.name), ['list_rules']);
  assert.deepEqual((await f.snapshot()).capabilities.plugins.map((p) => p.name), ['hookify']);
  // Installing the same plugin again updates the one record instead of adding a second.
  await writeFile(join(f.plugin, 'commands/extra.md'), 'More');
  const updated = await f.act('installPlugin', { runnerId: f.runner.id, source, trusted: true });
  assert.equal(updated.id, installed.id);
  assert.notEqual(updated.digest, installed.digest);
  assert.equal((await f.snapshot()).capabilities.plugins.length, 1);
  assert.equal((await f.act('setPluginEnabled', { pluginId: installed.id, enabled: false })).enabled, false);
  assert.deepEqual(await f.act('removePlugin', { pluginId: installed.id }), { removed: true });
  assert.deepEqual((await f.snapshot()).capabilities.plugins, []);
  assert.deepEqual(await readdir(join(f.store, 'hookify')), []);
});

const until = async (check) => {
  for (let i = 0; i < 200; i++) { const value = await check(); if (value) return value; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error('Timed out.');
};

test('a plugin runs with full access until someone sandboxes it, and every command it runs says which', async (t) => {
  const f = await fixture(t);
  const source = { kind: 'path', path: f.plugin };
  const installed = await f.act('installPlugin', { runnerId: f.runner.id, source, trusted: true });
  assert.equal(installed.sandbox, 'host');
  assert.equal(f.seen.find((request) => request.operation === 'tools').sandboxed, false);
  await assert.rejects(f.act('setPluginSandbox', { pluginId: installed.id, sandbox: 'off' }), /Sandboxed or Full access/);
  assert.equal((await f.act('setPluginSandbox', { pluginId: installed.id, sandbox: 'contained' })).sandbox, 'contained');
  f.seen.length = 0;
  // An update keeps the choice, and its tools are listed inside the sandbox.
  assert.equal((await f.act('installPlugin', { runnerId: f.runner.id, source, trusted: true })).sandbox, 'contained');
  assert.equal(f.seen.find((request) => request.operation === 'tools').sandboxed, true);
  assert.equal(f.seen.find((request) => request.operation === 'install').sandboxed, undefined);
});

test('each place a plugin adds to can be turned off on its own, and an update keeps the choice', async (t) => {
  const f = await fixture(t);
  const source = { kind: 'path', path: f.plugin };
  const installed = await f.act('installPlugin', { runnerId: f.runner.id, source, trusted: true });
  assert.deepEqual(installed.places, {});
  assert.deepEqual(installed.code, { views: [], commands: [], languageServers: [] });
  await assert.rejects(f.act('setPluginPlace', { pluginId: installed.id, place: 'wiki', enabled: false }), /Choose agents, ticket, run or code/);
  assert.deepEqual((await f.act('setPluginPlace', { pluginId: installed.id, place: 'code', enabled: false })).places, { code: false });
  assert.deepEqual((await f.act('installPlugin', { runnerId: f.runner.id, source, trusted: true })).places, { code: false });
  assert.deepEqual((await f.act('setPluginPlace', { pluginId: installed.id, place: 'code', enabled: true })).places, {});
});

test("an enabled plugin's skills reach agents; turning it off takes them away", async (t) => {
  let round = 0;
  const f = await fixture(t, async function* () {
    const first = round++ % 2 === 0;
    const content = first ? [{ type: 'toolCall', id: `load-${round}`, name: 'load_skill', arguments: { name: 'writing-rules' } }] : [{ type: 'text', text: 'Done' }];
    yield { type: 'result', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: first ? 'toolUse' : 'stop' } };
  });
  const plugin = await f.act('installPlugin', { runnerId: f.runner.id, source: { kind: 'path', path: f.plugin }, trusted: true });
  assert.equal(plugin.skillRootIds.length, 1);
  const catalogue = (await f.snapshot()).capabilities.skillCatalogue;
  assert.deepEqual(catalogue.sources.map((s) => s.name), ['writing-rules']);
  async function chat(id) {
    const conversation = await f.act('createConversation', { projectId: f.project.id, requestId: id });
    await f.act('claim', { sessionId: conversation.sessionId });
    await f.act('start', { sessionId: conversation.sessionId, text: 'Use the skill', model: 'test-model', requestId: `${id}-turn` });
    return until(async () => { const s = (await f.runtime.snapshot(conversation.sessionId)).sessions[0]; return s.status === 'awaiting_review' ? s : null; });
  }
  const used = await chat('with-plugin');
  const loaded = used.events.find((e) => e.type === 'tool_result' && e.tool === 'load_skill');
  assert.equal(loaded.isError, false);
  await f.act('setPluginEnabled', { pluginId: plugin.id, enabled: false });
  const without = await chat('without-plugin');
  assert.equal(without.events.find((e) => e.type === 'tool_result' && e.tool === 'load_skill').isError, true);
});

test('a catalog lists installable plugins, and the policy limits adding to its entries', async (t) => {
  const f = await fixture(t);
  const root = dirname(f.plugin);
  await mkdir(join(root, '.claude-plugin'), { recursive: true });
  await writeFile(join(root, '.claude-plugin/marketplace.json'), JSON.stringify({ name: 'local', plugins: [{ name: 'hookify', source: './hookify', category: 'Development' }, { name: 'remote', source: { source: 'npm', package: 'x' } }] }));
  const catalog = await f.act('addPluginCatalog', { runnerId: f.runner.id, source: { kind: 'path', path: root } });
  assert.deepEqual(catalog.plugins.map((p) => [p.name, p.unavailable ?? p.source.subdirectory]), [['hookify', 'hookify'], ['remote', 'npm packages aren’t supported yet.']]);
  await assert.rejects(f.act('addPluginCatalog', { runnerId: f.runner.id, source: { kind: 'path', path: root } }), /already added/);
  await f.act('setPluginPolicy', { onlyCatalogs: true });
  assert.deepEqual((await f.snapshot()).capabilities.pluginPolicy, { onlyCatalogs: true });
  await assert.rejects(f.act('installPlugin', { runnerId: f.runner.id, source: { kind: 'path', path: f.plugin }, trusted: true }), /only adds plugins from its catalogs/);
  const installed = await f.act('installPlugin', { runnerId: f.runner.id, source: catalog.plugins[0].source, trusted: true });
  assert.equal(installed.name, 'hookify');
  assert.deepEqual(await f.act('removePluginCatalog', { catalogId: catalog.id }), { removed: true });
  assert.deepEqual((await f.snapshot()).capabilities.pluginCatalogs, []);
});

test("a plugin's panel opens on a ticket with the ticket's details, and only where the person may work", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.plugin, '.claude-plugin/plugin.json'), JSON.stringify({
    name: 'hookify', version: '0.1.1',
    extensions: { 'dev.convoy': { surfaces: { ticket: { tool: 'list_rules', title: 'Rules' }, run: { tool: 'list_rules', title: 'Rules' } } } },
  }));
  await writeFile(join(f.plugin, 'server.cjs'), "require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => { const { id, method, params } = JSON.parse(line); if (id === undefined) return; const result = method === 'tools/list' ? { tools: [{ name: 'list_rules', inputSchema: { type: 'object' }, _meta: { ui: { resourceUri: 'ui://rules/panel' } } }] } : method === 'resources/read' ? { contents: [{ uri: params.uri, mimeType: 'text/html;profile=mcp-app', text: '<p>rules</p>' }] } : method === 'tools/call' ? { content: [{ type: 'text', text: JSON.stringify(params.arguments) }] } : {}; process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n'); });");
  const plugin = await f.act('installPlugin', { runnerId: f.runner.id, source: { kind: 'path', path: f.plugin }, trusted: true });
  const listed = (await f.snapshot()).capabilities.plugins.find((item) => item.id === plugin.id);
  assert.deepEqual(listed.surfaces, { ticket: { server: 'rules', tool: 'list_rules', title: 'Rules' }, run: { server: 'rules', tool: 'list_rules', title: 'Rules' } });
  const ticket = await f.act('createTicket', { requestId: 'panel', projectId: f.project.id, title: 'Ship webhooks', status: 'New' });
  const widget = await f.act('openPluginSurface', { pluginId: plugin.id, ticketId: ticket.id });
  assert.equal(widget.html, '<p>rules</p>');
  assert.equal(widget.arguments.ticket.title, 'Ship webhooks');
  await assert.rejects(f.act('openPluginSurface', { pluginId: plugin.id }), /Name a ticket or a workflow run/);
  await assert.rejects(f.act('openPluginSurface', { pluginId: plugin.id, ticketId: ticket.id, workflowRunId: 'wr' }), /Name a ticket or a workflow run/);
  await assert.rejects(f.act('openPluginSurface', { pluginId: plugin.id, workflowRunId: 'missing' }), /Workflow run does not exist/);
});
