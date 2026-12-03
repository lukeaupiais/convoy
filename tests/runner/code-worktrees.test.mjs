import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

async function setup() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'convoy-worktrees-')));
  const repository = join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repository], { stdio: 'pipe' });
  git(repository, 'config', 'user.name', 'Worktree Person');
  git(repository, 'config', 'user.email', 'worktree@example.com');
  await writeFile(join(repository, 'a.txt'), 'main\n');
  git(repository, 'add', '.');
  git(repository, 'commit', '-qm', 'Start');
  const codex = join(base, 'codex', 'feature');
  git(repository, 'worktree', 'add', '-q', '-b', 'codex/feature', codex);
  await writeFile(join(codex, 'a.txt'), 'codex\n');
  await writeFile(join(codex, '.env'), 'SECRET=1\n');
  const detached = join(base, 'detached');
  git(repository, 'worktree', 'add', '-q', '--detach', detached);
  const { path: workspace } = await executeRunner({ action: 'provision', repository, workspaceId: 'code-wt1234' });
  return { base, repository, codex, detached, workspace };
}

test('Code lists the repository’s other worktrees, leaving out Convoy’s own workspaces', async () => {
  const { repository, codex, detached, workspace } = await setup();
  const { worktrees } = await executeRunner({ action: 'worktree', workspace, operation: 'list' });
  const head = git(repository, 'rev-parse', '--short=7', 'HEAD');
  assert.deepEqual(worktrees, [
    { path: repository, branch: 'main' },
    { path: codex, branch: 'codex/feature' },
    { path: detached, branch: `${head} (detached)` },
  ]);
});

test('Code reads a listed worktree’s files read-only, and nothing outside the listed worktrees', async () => {
  const { base, repository, codex, workspace } = await setup();
  const main = await executeRunner({ action: 'worktree', workspace, operation: 'files', worktree: repository });
  assert.deepEqual(
    main.entries.map((entry) => entry.name),
    ['a.txt'],
    'Convoy’s own workspaces inside the main checkout stay out of its file tree',
  );
  const files = await executeRunner({ action: 'worktree', workspace, operation: 'files', worktree: codex });
  assert.deepEqual(files.entries, [{ name: 'a.txt', folder: false, ignored: false }]);
  const read = await executeRunner({ action: 'worktree', workspace, operation: 'read', worktree: codex, path: 'a.txt' });
  assert.equal(read.text, 'codex\n');
  assert.match(read.sha256, /^[0-9a-f]{64}$/);
  await assert.rejects(
    executeRunner({ action: 'worktree', workspace, operation: 'read', worktree: codex, path: '.env' }),
    /credential paths are blocked/,
  );
  await assert.rejects(
    executeRunner({ action: 'worktree', workspace, operation: 'read', worktree: codex, path: '../../repo/a.txt' }),
    /credential paths are blocked/,
  );
  for (const worktree of [base, workspace, join(codex, '..'), '/etc'])
    await assert.rejects(
      executeRunner({ action: 'worktree', workspace, operation: 'files', worktree }),
      /no longer part of this repository/,
    );
  await assert.rejects(
    executeRunner({ action: 'worktree', workspace, operation: 'write', worktree: codex }),
    /Unsupported worktree operation/,
  );
});
