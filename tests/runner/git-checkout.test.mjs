import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeRunner, processRun } from '../../packages/runner/src/runner-agent.mjs';
import { mainCheckout } from '../../packages/runner/src/data-access.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const runnerGit = (root, args) => processRun('git', args, { cwd: root });

async function repository(name = 'repo', base) {
  base ??= await realpath(await mkdtemp(join(tmpdir(), 'convoy-git-checkout-')));
  const path = join(base, name);
  execFileSync('git', ['init', '-q', '-b', 'main', path], { stdio: 'pipe' });
  git(path, 'config', 'user.name', 'Checkout Person');
  git(path, 'config', 'user.email', 'checkout@example.com');
  await writeFile(join(path, 'a.txt'), 'one\n');
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'Start');
  return { base, path };
}

async function opens(path, workspaceId) {
  const workspace = await executeRunner({ action: 'provision', repository: path, workspaceId });
  assert.equal(workspace.branch, `convoy/${workspaceId}`);
  assert.equal(git(workspace.path, 'rev-parse', '--show-toplevel'), workspace.path);
  await writeFile(join(workspace.path, 'a.txt'), 'two\n');
  const diff = await executeRunner({ action: 'diff', workspace: workspace.path });
  assert.match(diff.status, /M a\.txt/);
  return workspace;
}

test('a repository whose config points core.worktree at another folder still opens as its own folder', async () => {
  const { base, path } = await repository();
  const elsewhere = join(base, 'codex-worktree');
  await mkdir(elsewhere);
  git(path, 'config', 'core.worktree', elsewhere);
  await opens(path, 'stray-worktree');
  const own = await executeRunner({ action: 'diff', workspace: path });
  assert.doesNotMatch(own.status, /a\.txt/, 'the folder is compared with its own files, not the other folder');
});

test('a linked worktree made with git worktree add opens like any checkout', async () => {
  const { base, path } = await repository();
  const linked = join(base, 'linked');
  git(path, 'worktree', 'add', '-q', '-b', 'feature', linked);
  await opens(linked, 'from-linked');
  assert.equal(await mainCheckout(runnerGit, linked), path);
});

test('a clone whose .git is a file pointing at a separate Git directory opens', async () => {
  const { base, path: origin } = await repository('origin');
  const path = join(base, 'separate');
  execFileSync('git', ['clone', '-q', '--separate-git-dir', join(base, 'separate.git'), origin, path], { stdio: 'pipe' });
  await opens(path, 'separate-dir');
  assert.equal(await mainCheckout(runnerGit, path), path);
});

test('a repository nested inside another repository opens as itself', async () => {
  const { path: outer } = await repository('outer');
  const { path: inner } = await repository('inner', outer);
  await opens(inner, 'nested-repo');
});

test('choosing a folder that is not a repository root says which folder to choose', async () => {
  const { base, path } = await repository();
  await mkdir(join(path, 'src'));
  await assert.rejects(
    executeRunner({ action: 'provision', repository: join(path, 'src'), workspaceId: 'subfolder' }),
    new RegExp(`inside the Git repository at ${path}\\. Select that folder`),
  );
  const bare = join(base, 'bare.git');
  execFileSync('git', ['clone', '-q', '--bare', path, bare], { stdio: 'pipe' });
  await assert.rejects(
    executeRunner({ action: 'provision', repository: bare, workspaceId: 'bare' }),
    /bare Git repository/,
  );
  const plain = join(base, 'plain');
  await mkdir(plain);
  await assert.rejects(
    executeRunner({ action: 'provision', repository: plain, workspaceId: 'plain' }),
    /Select the folder of a Git repository/,
  );
});

test('a checkout whose changes exceed the output limit reports a truncated diff', async () => {
  const { path } = await repository();
  await writeFile(join(path, 'a.txt'), `${'changed line\n'.repeat(8000)}`);
  const diff = await executeRunner({ action: 'diff', workspace: path });
  assert.equal(diff.truncated, true);
  assert.match(diff.status, /M a\.txt/);
});
