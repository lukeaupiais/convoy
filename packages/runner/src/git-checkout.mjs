import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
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


/**
 * Keeps agents' worktrees (under `.convoy-worktrees`) out of `git status` in the checkout
 * itself, which Code opens directly, through the repository's own local exclude file.
 */
export async function excludeConvoyWorktrees(git, root, signal) {
  const found = await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'], signal);
  if (found.code !== 0) return;
  const file = join(found.output.trim(), 'info', 'exclude');
  let text = '';
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (text.split('\n').includes('/.convoy-worktrees/')) return;
  await mkdir(join(found.output.trim(), 'info'), { recursive: true });
  await writeFile(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}/.convoy-worktrees/\n`);
}
