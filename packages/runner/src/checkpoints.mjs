import { mkdtemp, rm, lstat, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const REF = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

/**
 * Chat checkpoints, like Cursor's and Claude Code's: before each message the agent
 * answers, the workspace's files are saved as a commit under refs/convoy/checkpoints,
 * without touching the branch, index or HEAD. Restoring one puts the files back as they
 * were: files changed or deleted since come back, files added since are removed.
 * Git-ignored files (dependencies, build output) are left alone, and commits stay.
 *
 * `git(args, env)` runs git in the workspace and resolves { code, output }.
 */
export async function checkpoint(git, root, request) {
  const name = String(request.name ?? '');
  if (!REF.test(name)) throw new Error('Invalid checkpoint name.');
  const ref = `refs/convoy/checkpoints/${name}`;
  if (request.operation === 'save') {
    const commit = await snapshot(git, `Convoy checkpoint ${name}`);
    const saved = await git(['update-ref', ref, commit]);
    if (saved.code !== 0) throw new Error('Unable to save the checkpoint.');
    return { commit };
  }
  if (request.operation === 'drop') {
    await git(['update-ref', '-d', ref]);
    return { dropped: true };
  }
  if (request.operation !== 'restore') throw new Error('Unsupported checkpoint operation.');
  const target = await git(['rev-parse', '--verify', '--quiet', `${ref}^{tree}`]);
  if (target.code !== 0) throw new Error('That checkpoint is no longer in the workspace.');
  const now = await snapshot(git, 'Convoy checkpoint (before restore)');
  const changed = await git(['diff-tree', '-r', '-z', '--no-renames', '--name-status', target.output.trim(), now]);
  if (changed.code !== 0 || changed.stopped) throw new Error('Too many changes to restore.');
  const parts = changed.output.split('\0').filter(Boolean);
  const added = [];
  const restored = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const [status, path] = [parts[index], parts[index + 1]];
    (status === 'A' ? added : restored).push(path);
  }
  for (const path of added) {
    const full = resolve(root, path);
    if (relative(root, full).startsWith('..')) throw new Error('Invalid Git path.');
    await rm(full, { force: true });
    // Leave no empty folders behind for files the agent created.
    for (let folder = dirname(full); folder !== root && !relative(root, folder).startsWith('..'); folder = dirname(folder)) {
      try {
        await rmdir(folder);
      } catch {
        break;
      }
    }
  }
  if (restored.length) {
    const index = await mkdtemp(join(tmpdir(), 'convoy-checkpoint-'));
    try {
      const env = { GIT_INDEX_FILE: join(index, 'index') };
      if ((await git(['read-tree', target.output.trim()], env)).code !== 0)
        throw new Error('Unable to read the checkpoint.');
      for (const path of restored) {
        try {
          if ((await lstat(resolve(root, path))).isDirectory()) await rm(resolve(root, path), { recursive: true });
        } catch {}
      }
      const written = await git(['checkout-index', '-f', '-z', '--stdin'], env, restored.join('\0'));
      if (written.code !== 0) throw new Error('Unable to restore the checkpoint’s files.');
    } finally {
      await rm(index, { recursive: true, force: true });
    }
  }
  return { restored: restored.length, removed: added.length };
}

/** The workspace's files, tracked and untracked but not ignored, as a commit on HEAD. */
async function snapshot(git, message) {
  const index = await mkdtemp(join(tmpdir(), 'convoy-checkpoint-'));
  try {
    const env = { GIT_INDEX_FILE: join(index, 'index') };
    const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD']);
    if (head.code === 0 && (await git(['read-tree', 'HEAD'], env)).code !== 0)
      throw new Error('Unable to read the workspace.');
    if ((await git(['add', '-A', '--', '.'], env)).code !== 0) throw new Error('Unable to save the workspace’s files.');
    const tree = await git(['write-tree'], env);
    if (tree.code !== 0) throw new Error('Unable to save the workspace’s files.');
    const commit = await git([
      '-c', 'user.name=Convoy', '-c', 'user.email=convoy@localhost',
      'commit-tree', tree.output.trim(), ...(head.code === 0 ? ['-p', head.output.trim()] : []), '-m', message,
    ]);
    if (commit.code !== 0) throw new Error('Unable to save the checkpoint.');
    return commit.output.trim();
  } finally {
    await rm(index, { recursive: true, force: true });
  }
}
