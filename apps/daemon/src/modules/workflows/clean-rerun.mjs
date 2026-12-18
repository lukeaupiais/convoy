import { PROOF_LIMITS } from './proof.mjs';

/** The most proof commands one clean-copy rerun runs. */
export const RERUN_LIMIT = 6;

const MARK = '@@convoy-rerun';
const quote = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

/** The distinct commands behind proven asks, in the order they appear. */
export function rerunCommands(proof) {
  const commands = [];
  for (const ask of proof?.asks ?? []) {
    if (ask.status !== 'proven') continue;
    for (const item of ask.evidence) {
      if (item.kind === 'screen' || commands.includes(item.command)) continue;
      commands.push(item.command);
    }
  }
  return commands.slice(0, RERUN_LIMIT);
}

/**
 * One shell script, run from the workspace: it checks out the workspace's commit in a temporary
 * worktree, applies the change and its new files, installs from the lockfile, runs each command,
 * and removes the copy. Ignored files (dependencies, build output, caches) never reach the copy.
 */
export function rerunScript(commands) {
  const output = PROOF_LIMITS.output;
  return [
    'set -u',
    'src=$(pwd)',
    `d=$(mktemp -d "\${TMPDIR:-/tmp}/convoy-clean-XXXXXX") || { echo "${MARK} error no temporary folder"; exit 0; }`,
    'patch="$d.patch"',
    `trap 'git -C "$src" worktree remove --force "$d" >/dev/null 2>&1; rm -rf "$d" "$patch"' EXIT`,
    `git rev-parse --verify --quiet HEAD >/dev/null || { echo "${MARK} error not a git checkout with a commit"; exit 0; }`,
    `git worktree add --detach --quiet "$d" HEAD >/dev/null 2>&1 || { echo "${MARK} error could not check out a clean copy"; exit 0; }`,
    'git diff HEAD --binary >"$patch"',
    `if [ -s "$patch" ]; then git -C "$d" apply --binary "$patch" || { echo "${MARK} error could not apply the change"; exit 0; }; fi`,
    `git ls-files -o --exclude-standard -z | tar --null -T - -cf - | tar -xf - -C "$d" || { echo "${MARK} error could not copy new files"; exit 0; }`,
    'cd "$d"',
    'run() { ( sh -c "$2" ) >"$d/.convoy-out" 2>&1 </dev/null; c=$?; ' +
      `echo "${MARK} begin $1"; tail -c ${output} "$d/.convoy-out"; echo; echo "${MARK} end $1 $c"; }`,
    'install=',
    'if [ -f package-lock.json ]; then install="npm ci";',
    'elif [ -f pnpm-lock.yaml ]; then install="pnpm install --frozen-lockfile";',
    'elif [ -f yarn.lock ]; then install="yarn install --immutable";',
    'elif [ -f uv.lock ]; then install="uv sync --frozen";',
    'elif [ -f Gemfile.lock ]; then install="bundle install"; fi',
    `if [ -n "$install" ]; then echo "${MARK} install $install"; run install "$install"; fi`,
    ...commands.map((command, index) => `run ${index} ${quote(command)}`),
  ].join('\n');
}

/** Reads the script's output back into the rerun record kept on the proof. */
export function readRerun(text, commands, { digest, at }) {
  const lines = String(text ?? '').split('\n');
  const error = lines
    .find((line) => line.startsWith(`${MARK} error `))
    ?.slice(`${MARK} error `.length);
  const installCommand = lines
    .find((line) => line.startsWith(`${MARK} install `))
    ?.slice(`${MARK} install `.length);
  const results = new Map();
  let open;
  let buffer = [];
  for (const line of lines) {
    const begin = line.match(new RegExp(`^${MARK} begin (\\S+)$`));
    const end = line.match(new RegExp(`^${MARK} end (\\S+) (\\d+)$`));
    if (begin) {
      open = begin[1];
      buffer = [];
    } else if (end && end[1] === open) {
      results.set(open, {
        code: Number(end[2]),
        output: buffer.join('\n').trim().slice(-PROOF_LIMITS.output),
      });
      open = undefined;
    } else if (open !== undefined) buffer.push(line);
  }
  const install = installCommand && results.get('install');
  return {
    at,
    ...(digest ? { digest } : {}),
    ...(error ? { error } : {}),
    ...(install
      ? { install: { command: installCommand, code: install.code, output: install.output } }
      : {}),
    commands: commands.flatMap((command, index) => {
      const result = results.get(String(index));
      return result ? [{ command, ...result }] : [];
    }),
  };
}
