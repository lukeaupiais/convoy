/**
 * Language servers for Code: one process per workspace and language, speaking the Language
 * Server Protocol over stdio. This side frames JSON-RPC messages and keeps what the server
 * says until the browser reads it; the browser's LSP client does everything else.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expand } from './plugin-mcp.mjs';
import { pinnedPlugin } from './plugin-revision.mjs';

/**
 * Each language's servers, best first. A server on the runner's PATH wins over the one
 * Convoy ships (`package`), so a person's own pinned version is used.
 */
export const LANGUAGE_SERVERS = {
  typescript: [{ bin: 'typescript-language-server', args: ['--stdio'], package: 'typescript-language-server' }],
  json: [{ bin: 'vscode-json-language-server', args: ['--stdio'], package: 'vscode-langservers-extracted' }],
  css: [{ bin: 'vscode-css-language-server', args: ['--stdio'], package: 'vscode-langservers-extracted' }],
  html: [{ bin: 'vscode-html-language-server', args: ['--stdio'], package: 'vscode-langservers-extracted' }],
  yaml: [{ bin: 'yaml-language-server', args: ['--stdio'], package: 'yaml-language-server' }],
  python: [
    { bin: 'pyright-langserver', args: ['--stdio'], package: 'pyright' },
    { bin: 'basedpyright-langserver', args: ['--stdio'] },
    { bin: 'pylsp', args: [] },
  ],
  go: [{ bin: 'gopls', args: [] }],
  rust: [{ bin: 'rust-analyzer', args: [] }],
};

const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
// What one read returns, kept under the runner transport's 8 MB frame.
const MAX_READ_BYTES = 4 * 1024 * 1024;
// Unread output beyond this means nobody is listening; the server is stopped.
const MAX_UNREAD_BYTES = 32 * 1024 * 1024;
const MAX_WAIT_MS = 25_000;

async function executable(path) {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The folder a server needs to see in the sandbox: the node_modules holding a Node server
 * and its dependencies, or a native server's own folder.
 */
function mountFor(file) {
  // The desktop app's archive is one file; the sandbox sees the folder holding it.
  const archive = file.indexOf('/app.asar/');
  if (archive >= 0) return dirname(file.slice(0, archive + '/app.asar'.length));
  const at = file.lastIndexOf('/node_modules/');
  return at >= 0 ? file.slice(0, at + '/node_modules'.length) : dirname(file);
}

async function onPath(bin, path) {
  for (const dir of (path ?? '').split(delimiter)) {
    if (dir && (await executable(join(dir, bin)))) return realpath(join(dir, bin));
  }
  return undefined;
}

/** The entry script of a server Convoy ships, run with this process's own Node. */
async function bundled(candidate) {
  if (!candidate.package) return undefined;
  try {
    const require = createRequire(import.meta.url);
    const manifest = require.resolve(`${candidate.package}/package.json`);
    const { bin } = JSON.parse(await readFile(manifest, 'utf8'));
    const entry = typeof bin === 'string' ? bin : bin?.[candidate.bin];
    // In the desktop app the script stays in its archive, which Electron's Node reads.
    return entry ? join(dirname(manifest), entry) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How to start a language's server on this computer: the command, its arguments, and the
 * folders it needs to see when it runs in the sandbox. Undefined when none is installed.
 */
export async function resolveLanguageServer(language, path = process.env.PATH) {
  const candidates = LANGUAGE_SERVERS[language];
  if (!candidates) throw new Error(`Code has no language server for ${language}.`);
  for (const candidate of candidates) {
    const found = await onPath(candidate.bin, path);
    if (found) return { command: found, args: candidate.args, mounts: [mountFor(found)] };
  }
  for (const candidate of candidates) {
    const script = await bundled(candidate);
    if (!script) continue;
    // Electron runs scripts as Node only when asked to.
    return {
      command: process.execPath,
      args: [script, ...candidate.args],
      mounts: [dirname(process.execPath), mountFor(script)],
      env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {},
    };
  }
  return undefined;
}

/**
 * A language server a plugin brings (its lspServers), read from the pinned plugin on this
 * runner, never from the request. ${PLUGIN_ROOT}, ${PLUGIN_DATA} and the runner's own
 * variables are filled in.
 */
export async function resolvePluginLanguageServer({ name, digest, server }, env = process.env, store) {
  const { path, data, record } = await pinnedPlugin({ name, digest }, store);
  const spec = Object.hasOwn(record.lspServers ?? {}, server) ? record.lspServers[server] : undefined;
  if (!spec) throw new Error('This plugin has no such language server.');
  await mkdir(data, { recursive: true });
  const vars = { ...env, PLUGIN_ROOT: path, PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: path, CLAUDE_PLUGIN_DATA: data };
  return {
    command: expand(spec.command, vars),
    args: expand(spec.args ?? [], vars),
    env: { ...expand(spec.env ?? {}, vars), PLUGIN_ROOT: path, PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: path, CLAUDE_PLUGIN_DATA: data },
  };
}

/** Splits a server's stdout into JSON-RPC message bodies by their Content-Length headers. */
export function messageReader(onMessage, onError) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) {
        if (buffer.length > 8192) onError(new Error('Language server sent an invalid header.'));
        return;
      }
      const length = Number(/content-length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString('ascii'))?.[1]);
      if (!Number.isInteger(length) || length > MAX_MESSAGE_BYTES) {
        onError(new Error('Language server sent an invalid message.'));
        return;
      }
      if (buffer.length < end + 4 + length) return;
      onMessage(buffer.subarray(end + 4, end + 4 + length).toString('utf8'));
      buffer = buffer.subarray(end + 4 + length);
    }
  };
}

export const frame = (message) => `Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`;

export class LanguageServerSupervisor {
  constructor({ idleMs = 120_000 } = {}) {
    this.servers = new Map();
    this.idleMs = idleMs;
    this.sweep = setInterval(() => this.stopIdle(), Math.min(idleMs, 30_000));
    this.sweep.unref?.();
  }
  get(serverId, owner) {
    const server = this.servers.get(serverId);
    if (!server || server.owner !== owner) throw new Error('This language server isn’t running any more.');
    return server;
  }
  /** Starts a server, replacing the workspace's earlier one for the same language. */
  start({ owner, language, command, args, cwd, env, rootUri }) {
    for (const server of this.servers.values())
      if (server.owner === owner && server.language === language) this.terminate(server);
    const serverId = randomUUID();
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const server = {
      serverId, owner, language, rootUri, child,
      state: 'running', error: undefined, stderr: '',
      messages: [], first: 0, unread: 0, waiters: new Set(), lastRead: Date.now(),
    };
    const wake = () => {
      for (const waiter of server.waiters) waiter();
      server.waiters.clear();
    };
    const fail = (error) => {
      server.error ??= error.message;
      this.terminate(server);
    };
    child.stdout.on(
      'data',
      messageReader((message) => {
        server.messages.push(message);
        server.unread += Buffer.byteLength(message);
        if (server.unread > MAX_UNREAD_BYTES) fail(new Error('Nobody is reading this language server.'));
        wake();
      }, fail),
    );
    child.stderr.on('data', (chunk) => {
      server.stderr = (server.stderr + chunk).slice(-4096);
    });
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      server.error = error.message;
    });
    child.on('close', (code) => {
      server.state = 'exited';
      if (code && !server.error) server.error = server.stderr.trim().split('\n').at(-1) || `Exited with code ${code}.`;
      wake();
    });
    server.wake = wake;
    this.servers.set(serverId, server);
    return { serverId, rootUri, state: server.state };
  }
  send(serverId, owner, messages) {
    const server = this.get(serverId, owner);
    if (!Array.isArray(messages) || !messages.length || !messages.every((value) => typeof value === 'string'))
      throw new Error('Send language server messages as JSON strings.');
    if (server.state !== 'running') throw new Error('This language server stopped.');
    for (const message of messages) {
      if (Buffer.byteLength(message) > MAX_MESSAGE_BYTES) throw new Error('This message is too large.');
      server.child.stdin.write(frame(message));
    }
    return { accepted: messages.length };
  }
  /** Messages after `cursor`, waiting up to `waitMs` for the first one. */
  async read(serverId, owner, cursor = 0, waitMs = 0, signal) {
    const server = this.get(serverId, owner);
    if (!Number.isInteger(cursor) || cursor < 0 || !Number.isInteger(waitMs) || waitMs < 0 || waitMs > MAX_WAIT_MS)
      throw new Error('Invalid language server cursor or wait.');
    server.lastRead = Date.now();
    // Messages before the cursor were delivered; they are let go.
    const delivered = Math.min(cursor, server.first + server.messages.length) - server.first;
    if (delivered > 0) {
      for (const message of server.messages.splice(0, delivered)) server.unread -= Buffer.byteLength(message);
      server.first += delivered;
    }
    if (!server.messages.length && server.state === 'running' && waitMs && !signal?.aborted) {
      await new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', done);
          server.waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, waitMs);
        signal?.addEventListener('abort', done, { once: true });
        server.waiters.add(done);
      });
      server.lastRead = Date.now();
    }
    const messages = [];
    let size = 0;
    for (const message of server.messages) {
      if (messages.length && size + message.length > MAX_READ_BYTES) break;
      messages.push(message);
      size += message.length;
    }
    return {
      serverId,
      messages,
      cursor: Math.max(cursor, server.first) + messages.length,
      state: server.state,
      ...(server.error ? { error: server.error } : {}),
    };
  }
  stop(serverId, owner) {
    const server = this.get(serverId, owner);
    this.terminate(server);
    this.servers.delete(serverId);
    return { serverId, state: 'exited' };
  }
  terminate(server) {
    if (server.state === 'running') {
      server.state = 'stopping';
      server.child.stdin.end();
      server.child.kill('SIGTERM');
      const kill = setTimeout(() => server.child.kill('SIGKILL'), 2000);
      kill.unref?.();
    }
    server.wake?.();
  }
  stopIdle(now = Date.now()) {
    for (const server of this.servers.values()) {
      if (server.waiters.size || now - server.lastRead < this.idleMs) continue;
      this.terminate(server);
      this.servers.delete(server.serverId);
    }
  }
  close() {
    clearInterval(this.sweep);
    for (const server of this.servers.values()) this.terminate(server);
    this.servers.clear();
  }
}

/** The runner's servers, shared by every workspace this process serves. */
export const languageServers = new LanguageServerSupervisor();

const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/**
 * The runner's language_* actions. A server runs with the terminal's authority: in the
 * sandbox, seeing the worktree at /workspace, unless the runner is trusted.
 */
export async function languageServer(request, root, cwd, signal, { accessMode, sandboxArgs, safeEnv, trustedEnv }) {
  const { action } = request;
  if (action === 'language_send') return languageServers.send(request.serverId, root, request.messages);
  if (action === 'language_read')
    return languageServers.read(request.serverId, root, request.cursor ?? 0, request.waitMs ?? 0, signal);
  if (action === 'language_stop') return languageServers.stop(request.serverId, root);
  if (action !== 'language_start') throw new Error('Unsupported language server operation.');
  const host = accessMode === 'trusted' ? trustedEnv() : safeEnv;
  if (request.plugin) {
    // A plugin's server runs as the plugin does: with your access, so only in a folder you trust.
    if (accessMode !== 'trusted') throw new Error('Trust this folder to use language servers from plugins.');
    const found = await resolvePluginLanguageServer(request.plugin, host);
    return languageServers.start({
      owner: root,
      language: `${request.plugin.name}/${request.plugin.server}`,
      command: found.command,
      args: found.args,
      cwd,
      env: { ...host, ...found.env },
      rootUri: pathToFileURL(root).href,
    });
  }
  const found = await resolveLanguageServer(request.language, host.PATH);
  if (!found) return { state: 'unavailable', language: request.language };
  if (accessMode === 'trusted')
    return languageServers.start({
      owner: root,
      language: request.language,
      command: found.command,
      args: found.args,
      cwd,
      env: { ...host, ...found.env },
      rootUri: pathToFileURL(root).href,
    });
  const args = await sandboxArgs(['exec', found.command, ...found.args].map(quote).join(' '));
  // The server's own folders, read-only, ahead of the shell that starts it.
  const binds = [...new Set(found.mounts)].flatMap((dir) => ['--ro-bind', dir, dir]);
  const path = [...new Set(found.mounts), '/usr/bin', '/bin'].join(':');
  const env = Object.entries(found.env ?? {}).flatMap(([name, value]) => ['--setenv', name, value]);
  args.splice(args.length - 3, 0, ...binds, '--setenv', 'PATH', path, ...env);
  return languageServers.start({
    owner: root,
    language: request.language,
    command: 'bwrap',
    args,
    cwd,
    env: safeEnv,
    rootUri: 'file:///workspace',
  });
}
