/**
 * Commit and push for a person's code workspace, as VS Code's Source control does them.
 *
 * Git runs on the runner itself with the computer's own Git identity and credentials,
 * because committing and pushing are the person's explicit actions, never an agent's.
 * Repository hooks stay disabled so opening Code never runs code from the repository.
 */
const MAX_MESSAGE_CHARS = 5000;
const PUSH_TIMEOUT_MS = 120_000;

/**
 * How the branch stands against its remote. Before it is published, `ahead` counts the
 * commits no remote branch has yet, so Code offers Publish only once there is work to share.
 */
export async function branchSync(git, root, signal) {
  const upstream = await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], signal);
  if (upstream.code !== 0) {
    const local = await git(root, ['rev-list', '--count', 'HEAD', '--not', '--remotes'], signal);
    return { upstream: null, ahead: Number(local.output.trim()) || 0, behind: 0 };
  }
  const counts = await git(root, ['rev-list', '--left-right', '--count', '@{u}...HEAD'], signal);
  const [behind, ahead] = counts.output.trim().split(/\s+/).map(Number);
  return { upstream: upstream.output.trim(), ahead: ahead || 0, behind: behind || 0 };
}

// Git's own words for the failures people can fix, said the way Code says them.
function failure(output, fallback) {
  if (/Please tell me who you are|empty ident|user\.email/i.test(output))
    return 'Set your Git name and email on the runner’s computer (git config --global user.name and user.email), then commit again.';
  if (/rejected|non-fast-forward|fetch first/i.test(output))
    return 'The remote branch has commits you don’t have. Pull them in the terminal, then push again.';
  if (/does not appear to be a git repository|No such remote|no configured push destination/i.test(output))
    return 'This repository has no origin remote to push to.';
  if (/Authentication failed|Permission denied|could not read Username|terminal prompts disabled/i.test(output))
    return 'Git couldn’t sign in to the remote. Set up Git credentials on the runner’s computer, then push again.';
  const detail = output.trim().split('\n').filter(Boolean).at(-1);
  return detail ? `${fallback} ${detail}` : fallback;
}

/** Commits every change in the workspace with the message, as VS Code does when nothing is staged. */
export async function commitAll(git, root, message, signal) {
  if (typeof message !== 'string' || !message.trim())
    throw new Error('Write a commit message first.');
  if (message.length > MAX_MESSAGE_CHARS)
    throw new Error(`Commit messages can be up to ${MAX_MESSAGE_CHARS} characters.`);
  const added = await git(root, ['add', '--all', '--', '.'], signal);
  if (added.code !== 0) throw new Error(failure(added.output, 'Git couldn’t stage the changes.'));
  const staged = await git(root, ['diff', '--cached', '--quiet'], signal);
  if (staged.code === 0) throw new Error('There’s nothing to commit.');
  const committed = await git(root, ['commit', '--quiet', '--file', '-'], signal, message.trim() + '\n');
  if (committed.code !== 0) throw new Error(failure(committed.output, 'Git couldn’t commit.'));
  const head = await git(root, ['rev-parse', '--short', 'HEAD'], signal);
  return { commit: head.output.trim(), sync: await branchSync(git, root, signal) };
}

/** A branch name Git and origin accept, such as a pull request's head branch. */
export function remoteBranch(name) {
  if (
    typeof name !== 'string' ||
    !/^[A-Za-z0-9._/-]{1,200}$/.test(name) ||
    /(^[-/.])|\.\.|\/\/|\.lock$|[/.]$|@\{/.test(name)
  )
    throw new Error('Choose a valid branch name.');
  return name;
}

/**
 * Pushes the branch; the first push publishes it to origin under its own name. With `target`,
 * pushes to that branch on origin instead, as Fix CI and merge does to a pull request's branch.
 */
export async function pushBranch(git, root, signal, target) {
  const sync = await branchSync(git, root, signal);
  const args = target
    ? ['push', '--porcelain', 'origin', `HEAD:refs/heads/${target}`]
    : sync.upstream
      ? ['push', '--porcelain']
      : ['push', '--porcelain', '--set-upstream', 'origin', 'HEAD'];
  const pushed = await git(root, args, signal, undefined, PUSH_TIMEOUT_MS);
  if (pushed.stopped) throw new Error('Pushing took too long and was stopped. Try again.');
  if (pushed.code !== 0) throw new Error(failure(pushed.output, 'Git couldn’t push.'));
  return { sync: await branchSync(git, root, signal) };
}
