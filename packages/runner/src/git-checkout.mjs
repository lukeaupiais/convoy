import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * How Convoy finds a checkout's repository, the way VS Code does: ask Git with
 * `rev-parse` rather than check paths, so linked worktrees (`git worktree add`),
 * submodules, `--separate-git-dir` clones and repositories nested in other
 * repositories all open as they do in VS Code.
 *
 * A folder holding its own `.git` is always its own working tree. Tools such as
 * worktree managers sometimes leave `core.worktree` in a repository's shared
 * config, which makes Git treat some other folder as the working tree; pinning
 * `--work-tree` keeps every command on the folder the person chose.
 */
export async function ownWorkTreeArgs(folder) {
  try {
    const info = await lstat(join(folder, '.git'));
    if (info.isDirectory() || info.isFile()) return ['--work-tree', folder];
  } catch {}
  return [];
}

/** The checkout's real path, or an error that says which folder to choose instead. */
export async function repositoryCheckout(git, folder, signal) {
  const root = await realpath(folder);
  const result = await git(
    root,
    ['rev-parse', '--path-format=absolute', '--show-toplevel'],
    signal,
  );
  if (result.code !== 0) {
    if (/must be run in a work tree/i.test(result.output))
      throw new Error('This is a bare Git repository, which has no files. Select one of its worktrees instead.');
    throw new Error('Select the folder of a Git repository.');
  }
  const top = result.output.trim();
  if (top !== root)
    throw new Error(`This folder is inside the Git repository at ${top}. Select that folder instead.`);
  return root;
}

