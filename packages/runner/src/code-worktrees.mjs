import { realpath } from 'node:fs/promises';
import { sep } from 'node:path';

/**
 * The repository's other worktrees, as VS Code's Source control lists them: the main checkout
 * and every `git worktree add` folder, such as the ones Codex or a person made. Convoy's own
 * agents' workspaces under `.convoy-worktrees` are left out, since Code lists agent branches
 * on their own. Code opens these read-only, as the person.
 */
export async function otherWorktrees(git, root, signal) {
  const result = await git(root, ['worktree', 'list', '--porcelain', '-z'], signal);
  if (result.code !== 0) throw new Error('Git could not list this repository’s worktrees.');
  const worktrees = [];
  for (const record of result.output.split('\0\0')) {
    const fields = record.split('\0').filter(Boolean);
    const path = fields.find((field) => field.startsWith('worktree '))?.slice(9);
    if (!path || fields.some((field) => field === 'bare' || field.startsWith('prunable'))) continue;
    // Copies Code made before it opened your checkout directly stay listed, so their changes can still be read.
    const parts = path.split(sep);
    const convoy = parts.indexOf('.convoy-worktrees');
    if (convoy >= 0 && !parts[convoy + 1]?.startsWith('code-')) continue;
    const branch = fields.find((field) => field.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//, '');
    const head = fields.find((field) => field.startsWith('HEAD '))?.slice(5);
    worktrees.push({ path, branch: branch ?? `${head?.slice(0, 7) ?? 'unknown'} (detached)` });
  }
  return worktrees;
}

/** The real path of `wanted` when it is one of the repository's listed worktrees, never any other folder. */
export async function listedWorktree(git, root, wanted, signal) {
  if (typeof wanted !== 'string' || !wanted) throw new Error('Choose a worktree.');
  for (const { path } of await otherWorktrees(git, root, signal)) {
    if (path !== wanted) continue;
    try {
      return await realpath(path);
    } catch {
      break;
    }
  }
  throw new Error('That worktree is no longer part of this repository. Open the branch menu again.');
}
