import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pluginStore } from '../../packages/runner/src/plugin-store.mjs';
import { PluginViewSupervisor, pluginView } from '../../packages/runner/src/plugin-views.mjs';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';

async function setup(t) {
  const base = await mkdtemp(join(tmpdir(), 'convoy-plugin-view-'));
  const source = join(base, 'graph');
  const store = join(base, 'store');
  await mkdir(join(source, '.claude-plugin'), { recursive: true });
  await writeFile(
    join(source, '.claude-plugin/plugin.json'),
    JSON.stringify({
      name: 'graph',
      extensions: {
        'dev.convoy': {
          code: {
            views: [
              { id: 'system', title: 'System', command: [process.execPath, '${CLAUDE_PLUGIN_ROOT}/view.mjs', '${port}', '${workspaceFolder}'], path: '/embedded/index.html' },
              { id: 'broken', title: 'Broken', command: [process.execPath, '-e', 'console.error("no graph"); process.exit(1)', '${port}'] },
            ],
          },
        },
      },
    }),
  );
  // A view that says which folder it shows.
  await writeFile(
    join(source, 'view.mjs'),
    "import { createServer } from 'node:http';\nconst [port, folder] = process.argv.slice(2);\ncreateServer((req, res) => res.end(`${req.url} ${folder}`)).listen(Number(port), '127.0.0.1');\n",
  );
  const installed = await pluginStore({ operation: 'install', source: { kind: 'path', path: source } }, undefined, store);
  const workspace = await mkdtemp(join(tmpdir(), 'convoy-plugin-view-ws-'));
  const views = new PluginViewSupervisor({ startMs: 10_000 });
  t.after(() => views.close());
  return { store, workspace, views, plugin: { name: 'graph', digest: installed.record.digest } };
}

test('a plugin view starts once per folder on a free port, from the pinned plugin, and answers through Convoy', async (t) => {
  const { store, workspace, views, plugin } = await setup(t);
  const target = { ...plugin, view: 'system' };
  const started = await views.start(workspace, target, process.env, store);
  assert.equal(started.path, '/embedded/index.html');
  assert.equal(started.title, 'System');
  assert.deepEqual(await views.start(workspace, target, process.env, store), started);
  const answer = await views.fetch(workspace, target, { method: 'GET', path: '/embedded/index.html' });
  assert.equal(Buffer.from(answer.body, 'base64').toString(), `/embedded/index.html ${workspace}`);
  views.stop(workspace, target);
  assert.throws(() => views.fetch(workspace, target, { path: '/' }), /stopped/);
});

test('a view that exits says why, and an unknown view is refused', async (t) => {
  const { store, workspace, views, plugin } = await setup(t);
  await assert.rejects(views.start(workspace, { ...plugin, view: 'broken' }, process.env, store), /Broken didn’t start: no graph/);
  await assert.rejects(views.start(workspace, { ...plugin, view: 'other' }, process.env, store), /no such view/);
});

test('plugin views open only in a folder you trust, and the runner accepts the request', async () => {
  await assert.rejects(
    pluginView({ operation: 'start', plugin: { name: 'graph', digest: 'a'.repeat(64), view: 'system' } }, '/tmp', undefined, { accessMode: 'contained', env: () => ({}) }),
    /Trust this folder to open views from plugins/,
  );
  await assert.rejects(
    executeRunner({ action: 'plugin_view', workspace: '/nonexistent-convoy-folder', operation: 'start', plugin: {}, extra: 1 }),
    /Unsupported field for plugin_view: extra/,
  );
});
