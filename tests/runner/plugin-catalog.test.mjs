import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pluginStore } from '../../packages/runner/src/index.mjs';
import { normalizeCatalog } from '../../packages/runner/src/plugin-catalog.mjs';

const catalog = { kind: 'git', url: 'https://github.com/acme/plugins.git' };

test('Claude and Codex marketplace entries become installable sources', () => {
  const read = normalizeCatalog({
    name: 'acme', metadata: { pluginRoot: './plugins' },
    plugins: [
      { name: 'a', source: './a', description: 'A', category: 'Dev' },
      { name: 'b', source: { source: 'github', repo: 'acme/b', ref: 'v1' } },
      { name: 'c', source: { source: 'git-subdir', url: 'https://git.example/x.git', path: 'tools/c' } },
      { name: 'd', source: { source: 'local', path: './extra/d' }, interface: { displayName: 'Dee' } },
      { name: 'e', source: { source: 'npm', package: 'e' } },
      { name: 'f', source: './../escape' },
      { name: 'g', source: './g', policy: { installation: 'NOT_AVAILABLE' } },
    ],
  }, catalog);
  assert.equal(read.name, 'acme');
  assert.deepEqual(read.plugins.map((p) => p.source ?? p.unavailable), [
    { ...catalog, subdirectory: 'plugins/a' },
    { kind: 'git', url: 'https://github.com/acme/b.git', ref: 'v1' },
    { kind: 'git', url: 'https://git.example/x.git', subdirectory: 'tools/c' },
    { ...catalog, subdirectory: 'extra/d' },
    'npm packages aren’t supported yet.',
    'Catalog paths must stay inside the catalog.',
  ]);
  assert.equal(read.plugins[3].displayName, 'Dee');
});

test('the runner reads a catalog folder in either layout', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'convoy-catalog-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  await mkdir(join(base, '.agents/plugins'), { recursive: true });
  await writeFile(join(base, '.agents/plugins/marketplace.json'), JSON.stringify({ name: 'codex', plugins: [{ name: 'x', source: { source: 'local', path: './plugins/x' } }] }));
  const result = await pluginStore({ operation: 'catalog', source: { kind: 'path', path: base } });
  assert.deepEqual(result.catalog.plugins[0].source, { kind: 'path', path: base, subdirectory: 'plugins/x' });
  await assert.rejects(pluginStore({ operation: 'catalog', source: { kind: 'path', path: join(base, '.agents') } }), /No marketplace.json/);
});
