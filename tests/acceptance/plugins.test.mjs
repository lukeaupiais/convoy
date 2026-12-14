import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { pluginStore } from '../../packages/runner/src/index.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-plugins-'));
  const repository = join(directory, 'repository'), store = join(directory, 'store'), plugin = join(directory, 'hookify');
  await mkdir(repository);
  const files = {
    '.claude-plugin/plugin.json': JSON.stringify({ name: 'hookify', version: '0.1.1', description: 'Hooks from rules' }),
    'skills/writing-rules/SKILL.md': '---\nname: writing-rules\ndescription: Rules\n---\nWrite rules.',
    'commands/hookify.md': 'Make a hook',
    'hooks/hooks.json': JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'true' }] }] } }),
    '.lsp.json': '{}',
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(plugin, path)), { recursive: true });
    await writeFile(join(plugin, path), content);
  }
  const runners = {
    pluginStore: async (_runner, request, signal) => pluginStore(request, signal, store),
    close: async () => {},
    execute: async (_runner, request) => {
      if (request.action === 'probe') return { repository, tools: ['read_file'], shell: false };
      throw new Error(`Unexpected execution ${request.action}`);
    },
  };
  const runtime = await createRuntime({ directory: join(directory, 'state'), runners, models: [{ id: 'test-model' }], auth: { token: async () => 'token', status: async () => ({ connected: true }) }, generate: async function* () {} });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  const act = (action, args = {}) => runtime.command({ action, client: 'plugins-test-client', ...args });
  await act('registerRunner', { name: 'Plugin host', repository, kind: 'local' });
  const runner = (await runtime.snapshot()).runners[0];
  return { act, runner, plugin, store, snapshot: () => runtime.snapshot() };
}

test('a plugin is inspected, installed, pinned, turned off and removed', async (t) => {
  const f = await fixture(t);
  const source = { kind: 'path', path: f.plugin };
  const preview = await f.act('inspectPlugin', { runnerId: f.runner.id, source });
  assert.deepEqual({ name: preview.name, format: preview.format, skills: preview.skills, commands: preview.commands, hooks: preview.hooks, skipped: preview.skipped },
    { name: 'hookify', format: 'claude', skills: ['writing-rules'], commands: ['hookify'], hooks: ['PreToolUse'], skipped: ['LSP servers'] });
  await assert.rejects(readdir(f.store), /ENOENT/);
  await assert.rejects(f.act('installPlugin', { runnerId: f.runner.id, source, trusted: false }), /trust this plugin/);
  const installed = await f.act('installPlugin', { runnerId: f.runner.id, source, trusted: true });
  assert.equal(installed.enabled, true);
  assert.equal(installed.path, join(f.store, 'hookify', installed.digest));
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
