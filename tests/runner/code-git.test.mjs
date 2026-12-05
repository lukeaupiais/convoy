import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

async function workspace() {
  const base = await mkdtemp(join(tmpdir(), 'convoy-code-git-'));
  const origin = join(base, 'origin.git');
  const repository = join(base, 'repo');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { stdio: 'pipe' });
  execFileSync('git', ['clone', '-q', origin, repository], { stdio: 'pipe' });
  git(repository, 'config', 'user.name', 'Code Person');
  git(repository, 'config', 'user.email', 'code@example.com');
  await writeFile(join(repository, 'a.txt'), 'one\n');
  git(repository, 'add', '.');
  git(repository, 'commit', '-qm', 'Start');
  git(repository, 'push', '-q', 'origin', 'main');
  const { path } = await executeRunner({ action: 'provision', repository, workspaceId: 'code-test1234' });
  return { origin, path };
}

test('Code commits every change, publishes the branch, then pushes new commits', async () => {
  const { origin, path } = await workspace();
  await assert.rejects(executeRunner({ action: 'commit', workspace: path, message: 'x' }), /nothing to commit/);
  await writeFile(join(path, 'a.txt'), 'two\n');
  await writeFile(join(path, 'b.txt'), 'new\n');
  await assert.rejects(executeRunner({ action: 'commit', workspace: path, message: '  ' }), /commit message/);

  const committed = await executeRunner({ action: 'commit', workspace: path, message: 'Change a, add b' });
  assert.match(committed.commit, /^[0-9a-f]{7,}$/);
  assert.deepEqual(committed.sync, { upstream: null, ahead: 1, behind: 0 });
  assert.equal(git(path, 'status', '--short'), '');
  assert.equal(git(path, 'log', '-1', '--format=%s|%an'), 'Change a, add b|Code Person');
  assert.deepEqual((await executeRunner({ action: 'diff', workspace: path })).sync, committed.sync);

  const published = await executeRunner({ action: 'push', workspace: path });
  assert.deepEqual(published.sync, { upstream: 'origin/convoy/code-test1234', ahead: 0, behind: 0 });
  assert.equal(git(origin, 'rev-parse', 'convoy/code-test1234'), git(path, 'rev-parse', 'HEAD'));

  await writeFile(join(path, 'b.txt'), 'newer\n');
  const next = await executeRunner({ action: 'commit', workspace: path, message: 'Change b' });
  assert.equal(next.sync.ahead, 1);
  assert.equal((await executeRunner({ action: 'push', workspace: path })).sync.ahead, 0);
  assert.equal(git(origin, 'log', '-1', '--format=%s', 'convoy/code-test1234'), 'Change b');
});

test('a workspace can start from a branch on origin and push back to it', async () => {
  const { origin, path: first } = await workspace();
  git(first, 'checkout', '-qb', 'sam/cvy-7-fix');
  await writeFile(join(first, 'a.txt'), 'pr\n');
  git(first, 'commit', '-qam', 'PR work');
  git(first, 'push', '-q', 'origin', 'sam/cvy-7-fix');
  const repository = join(first, '..', '..');
  await assert.rejects(
    executeRunner({ action: 'provision', repository, workspaceId: 'task-fix-bad', branch: '-x' }),
    /valid branch name/,
  );
  const { path } = await executeRunner({ action: 'provision', repository, workspaceId: 'task-fix-1234', branch: 'sam/cvy-7-fix' });
  assert.equal(git(path, 'log', '-1', '--format=%s'), 'PR work');
  assert.equal(git(path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'convoy/task-fix-1234');
  await writeFile(join(path, 'a.txt'), 'fixed\n');
  await executeRunner({ action: 'commit', workspace: path, message: 'Fix the checks' });
  await executeRunner({ action: 'push', workspace: path, branch: 'sam/cvy-7-fix' });
  assert.equal(git(origin, 'log', '-1', '--format=%s', 'sam/cvy-7-fix'), 'Fix the checks');
  assert.throws(() => git(origin, 'rev-parse', '--verify', '-q', 'convoy/task-fix-1234'));
});
