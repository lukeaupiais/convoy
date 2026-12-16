import { constants } from 'node:fs';
import { access, lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/**
 * A plugin set to "Sandboxed" starts its commands (stdio MCP servers and
 * hooks) through Bubblewrap: no network, the system's /usr read-only, the
 * plugin's own files read-only, its data folder writable, the folder it
 * works in read-only with credential files hidden, and only the environment
 * Convoy gives it. A plugin on "Full access" runs as the runner's user, the
 * way VS Code runs its extensions.
 */

const SYSTEM = ['/usr', '/bin', '/lib', '/lib64'];
const SYSTEM_FILES = ['/etc/ld.so.cache', '/etc/alternatives', '/etc/localtime', '/etc/passwd', '/etc/group'];
const HIDDEN = ['.env', '.convoy', '.codex', '.ssh'];
const HOST_ONLY = /^(PATH|HOME|https?_proxy|HTTPS?_PROXY|NO_PROXY|no_proxy|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)$/;

const inside = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const isSystem = (path) => SYSTEM.some((folder) => inside(path, folder));

async function executable(path) {
  try {
    await access(path, constants.X_OK);
    return (await lstat(path)).isDirectory() ? undefined : path;
  } catch {
    return undefined;
  }
}

/** Finds a command the way a shell would: absolute, relative to `cwd`, or on PATH. */
export async function findCommand(command, cwd, path = process.env.PATH ?? '/usr/bin:/bin') {
  if (isAbsolute(command)) return executable(command);
  if (command.includes('/')) return executable(resolve(cwd, command));
  for (const folder of path.split(':').filter(Boolean)) {
    const found = await executable(join(folder, command));
    if (found) return found;
  }
  return undefined;
}

/**
 * The folder a command was installed in, such as a virtualenv or a Node
 * install: the parent of its bin folder, unless that would expose the
 * whole home folder or more, when it is just the command's own folder.
 */
function installFolder(path) {
  const home = homedir();
  const prefix = dirname(dirname(path));
  return prefix === '/' || inside(home, prefix) ? dirname(path) : prefix;
}

async function exists(path) {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}

/** Turns a plugin command into the Bubblewrap command that runs it contained. */
export async function sandboxCommand({ command, args = [], cwd, env = {}, root, data }) {
  const bwrap = await findCommand('bwrap');
  if (!bwrap) throw new Error('Sandboxed plugins need Bubblewrap (bwrap) on the runner.');
  const found = await findCommand(command, cwd);
  if (!found) throw new Error(`${command} isn't installed on the runner.`);
  const resolved = await realpath(found).catch(() => found);
  const installs = [...new Set([found, resolved].filter((path) => !isSystem(path)).map(installFolder))];
  const argv = ['--unshare-all', '--die-with-parent', '--new-session'];
  for (const path of SYSTEM) if (await exists(path)) argv.push('--ro-bind', path, path);
  for (const path of SYSTEM_FILES) argv.push('--ro-bind-try', path, path);
  argv.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp');
  for (const path of installs) argv.push('--ro-bind', path, path);
  argv.push('--ro-bind', root, root, '--bind', data, data);
  if (!inside(cwd, root)) {
    argv.push('--ro-bind', cwd, cwd);
    for (const name of HIDDEN) {
      const info = await exists(join(cwd, name));
      if (info) argv.push(...(info.isDirectory() ? ['--tmpfs', join(cwd, name)] : ['--ro-bind', '/dev/null', join(cwd, name)]));
    }
  }
  argv.push('--chdir', cwd, '--', found, ...args);
  // The environment reaches bwrap, not its command line, which other users can read.
  const contained = Object.fromEntries(Object.entries(env).filter(([name]) => !HOST_ONLY.test(name)));
  const bins = installs.map((path) => join(path, 'bin')).concat(installs, ['/usr/bin', '/bin']);
  return {
    command: bwrap,
    args: argv,
    env: { ...contained, PATH: [...new Set(bins)].join(':'), HOME: '/tmp', LANG: env.LANG ?? 'C.UTF-8' },
  };
}
