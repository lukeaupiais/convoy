import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readdir, appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pluginStore } from '../../packages/runner/src/index.mjs';

async function setup(t, files) {
  const base = await mkdtemp(join(tmpdir(), 'convoy-plugin-store-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const source = join(base, 'source');
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return { source, store: join(base, 'store') };
}
const good = { '.claude-plugin/plugin.json': { name: 'acme', version: '1.0.0' }, 'skills/a/SKILL.md': '---\nname: a\ndescription: A\n---\nA', 'node_modules/x/index.js': '', '.git/HEAD': 'ref' };

test('installs a runner folder once per revision and re-verifies it', async (t) => {
  const { source, store } = await setup(t, good);
  const first = await pluginStore({ operation: 'install', source: { kind: 'path', path: source } }, undefined, store);
  assert.equal(first.status, 'installed');
  assert.equal(first.path, join(store, 'acme', first.record.digest));
  assert.deepEqual((await readdir(first.path)).sort(), ['.claude-plugin', 'skills']);
  const again = await pluginStore({ operation: 'install', source: { kind: 'path', path: source } }, undefined, store);
  assert.equal(again.path, first.path);
  assert.deepEqual(await readdir(join(store, 'acme')), [first.record.digest]);
  const read = { operation: 'read', name: 'acme', digest: first.record.digest };
  assert.equal((await pluginStore(read, undefined, store)).status, 'current');
  await appendFile(join(first.path, 'skills/a/SKILL.md'), 'tampered');
  assert.equal((await pluginStore(read, undefined, store)).status, 'changed');
  assert.equal((await pluginStore({ operation: 'remove', name: 'acme', digest: first.record.digest }, undefined, store)).status, 'removed');
  assert.equal((await pluginStore(read, undefined, store)).status, 'missing');
});

test('does not store a plugin with errors and refuses unsafe sources', async (t) => {
  const { source, store } = await setup(t, { '.claude-plugin/plugin.json': { name: 'acme', hooks: '../x.json' } });
  const result = await pluginStore({ operation: 'install', source: { kind: 'path', path: source } }, undefined, store);
  assert.equal(result.status, 'invalid');
  await assert.rejects(readdir(store), /ENOENT/);
  for (const url of ['http://example.com/p.git', 'https://user:token@example.com/p.git', 'file:///etc', '--upload-pack=x'])
    await assert.rejects(pluginStore({ operation: 'install', source: { kind: 'git', url } }, undefined, store), /https:\/\/ URLs/);
  await assert.rejects(pluginStore({ operation: 'install', source: { kind: 'path', path: source, subdirectory: '../..' } }, undefined, store), /relative path/);
  await assert.rejects(pluginStore({ operation: 'read', name: '../x', digest: 'a'.repeat(64) }, undefined, store), /Invalid plugin revision/);
});

test('inspects a plugin without storing it', async (t) => {
  const { source, store } = await setup(t, good);
  const result = await pluginStore({ operation: 'inspect', source: { kind: 'path', path: source } }, undefined, store);
  assert.equal(result.status, 'inspected');
  assert.equal(result.record.name, 'acme');
  await assert.rejects(readdir(store), /ENOENT/);
});
