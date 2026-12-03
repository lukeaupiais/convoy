import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';

async function workspace() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'convoy-explorer-')));
  const repository = join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repository], { stdio: 'pipe' });
  await writeFile(join(repository, 'a.txt'), 'a\n');
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'add', '.'], { cwd: repository });
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'Start'], { cwd: repository });
  return (await executeRunner({ action: 'provision', repository, workspaceId: 'code-ex1234' })).path;
}
const change = (root, operation, path, to) => executeRunner({ action: 'explorer', workspace: root, operation, path, to });

test('the explorer makes folders, moves and renames, and deletes inside the workspace', async () => {
  const root = await workspace();
  await change(root, 'mkdir', 'src/lib');
  await assert.rejects(change(root, 'mkdir', 'src'), /already exists/);
  await change(root, 'move', 'a.txt', 'src/lib/b.txt');
  assert.equal(await readFile(join(root, 'src/lib/b.txt'), 'utf8'), 'a\n');
  await change(root, 'move', 'src/lib', 'src/util');
  assert.deepEqual(await readdir(join(root, 'src')), ['util']);
  await assert.rejects(change(root, 'move', 'src', 'src/util/src'), /into itself/);
  await writeFile(join(root, 'c.txt'), 'c\n');
  await assert.rejects(change(root, 'move', 'c.txt', 'src/util/b.txt'), /already exists/);
  await change(root, 'delete', 'src');
  await assert.rejects(readdir(join(root, 'src')), /ENOENT/);
});

test('explorer changes stay off internal and credential paths and outside the workspace', async () => {
  const root = await workspace();
  await assert.rejects(change(root, 'delete', '.git'), /internal and credential paths/);
  await assert.rejects(change(root, 'mkdir', '../outside'), /internal and credential paths/);
  await assert.rejects(change(root, 'move', 'a.txt', '.env'), /internal and credential paths/);
  await assert.rejects(change(root, 'delete', 'missing.txt'), /ENOENT/);
  await assert.rejects(change(root, 'chmod', 'a.txt'), /Unsupported explorer change/);
});
