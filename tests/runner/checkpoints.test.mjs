import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { processRun } from '../../packages/runner/src/runner-agent.mjs';
import { checkpoint } from '../../packages/runner/src/checkpoints.mjs';

const exists = (path) => access(path).then(() => true, () => false);

test('a checkpoint restores changed, deleted and added files without touching commits or ignored files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'convoy-checkpoint-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (args, env = {}, input) => processRun('git', args, { cwd: root, env: { ...process.env, ...env }, input });
  await git(['init', '-q', '-b', 'main']);
  await writeFile(join(root, '.gitignore'), 'node_modules/\n');
  await writeFile(join(root, 'a.txt'), 'one\n');
  await writeFile(join(root, 'gone.txt'), 'keep me\n');
  await git(['add', '-A']);
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base']);
  await writeFile(join(root, 'draft.txt'), 'untracked before\n');
  const saved = await checkpoint(git, root, { operation: 'save', name: 's1-4' });
  assert.match(saved.commit, /^[0-9a-f]{40}$/);
  const head = (await git(['rev-parse', 'HEAD'])).output.trim();
  const status = (await git(['status', '--porcelain'])).output;

  await writeFile(join(root, 'a.txt'), 'two\n');
  await rm(join(root, 'gone.txt'));
  await mkdir(join(root, 'src/new'), { recursive: true });
  await writeFile(join(root, 'src/new/file.js'), 'x\n');
  await mkdir(join(root, 'node_modules'));
  await writeFile(join(root, 'node_modules/dep.js'), 'dep\n');

  const result = await checkpoint(git, root, { operation: 'restore', name: 's1-4' });
  assert.deepEqual(result, { restored: 2, removed: 1 });
  assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'one\n');
  assert.equal(await readFile(join(root, 'gone.txt'), 'utf8'), 'keep me\n');
  assert.equal(await readFile(join(root, 'draft.txt'), 'utf8'), 'untracked before\n');
  assert.equal(await exists(join(root, 'src')), false);
  assert.equal(await exists(join(root, 'node_modules/dep.js')), true);
  assert.equal((await git(['rev-parse', 'HEAD'])).output.trim(), head);
  assert.equal((await git(['status', '--porcelain'])).output, status);
  await assert.rejects(checkpoint(git, root, { operation: 'restore', name: 'missing' }), /no longer/);
  await assert.rejects(checkpoint(git, root, { operation: 'save', name: '../x' }), /Invalid/);
});
