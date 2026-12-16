import { cp, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { readPluginPackage } from './plugin-package.mjs';
import { processRun } from './runner-agent.mjs';
import { pluginDataPath, pluginMcp } from './plugin-mcp.mjs';
import { runHooks } from './plugin-hooks.mjs';
import { readCatalog } from './plugin-catalog.mjs';

/**
 * Installs plugin packages into an immutable, content-addressed store on the
 * runner: `<store>/<name>/<digest>`. A revision is never changed after it is
 * written, so a pinned digest always means the same files.
 */

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const SKIP = new Set(['.git', 'node_modules']);
const PASS_THROUGH = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE', 'GIT_SSL_CAINFO'];

export function pluginStoreRoot(env = process.env) {
  return resolve(env.CONVOY_PLUGIN_DIR ?? join(homedir(), '.convoy', 'plugins'));
}

function subdirectory(value) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || isAbsolute(value) || value.includes('\\') || value.split('/').some((part) => !part || part === '..' || part === '.'))
    throw new Error('Plugin subfolder must be a relative path inside the repository.');
  return value;
}

/** Clones a public HTTPS git repository without hooks, prompts or submodules. */
async function clone(source, into, signal) {
  if (typeof source.url !== 'string' || !/^https:\/\/[^\s@]+$/.test(source.url)) throw new Error('Git sources must be https:// URLs without credentials.');
  if (source.ref !== undefined && (typeof source.ref !== 'string' || !/^[A-Za-z0-9._/-]{1,200}$/.test(source.ref) || source.ref.startsWith('-')))
    throw new Error('Invalid git ref.');
  const args = ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=never', 'clone', '--depth', '1', '--no-recurse-submodules', ...(source.ref ? ['--branch', source.ref] : []), '--', source.url, into];
  // Only what git needs to reach the network; no tokens or credential helpers from the runner.
  const env = { PATH: process.env.PATH, HOME: tmpdir(), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' };
  for (const name of PASS_THROUGH) if (process.env[name]) env[name] = process.env[name];
  const result = await processRun('git', args, { signal, timeout: 120000, env });
  if (result.code !== 0) throw new Error(`Couldn't clone ${source.url}: ${result.output.trim().split('\n').at(-1) ?? 'git failed'}`);
}

async function install(request, store, signal) {
  const source = request.source ?? {};
  const scratch = await mkdtemp(join(tmpdir(), 'convoy-plugin-'));
  try {
    let folder;
    if (source.kind === 'path') {
      if (typeof source.path !== 'string' || !isAbsolute(source.path)) throw new Error('A plugin folder must be an absolute path on the runner.');
      folder = join(source.path, subdirectory(source.subdirectory));
    } else if (source.kind === 'git') {
      await clone(source, join(scratch, 'repo'), signal);
      folder = join(scratch, 'repo', subdirectory(source.subdirectory));
    } else throw new Error('Plugin source must be a runner folder or a git URL.');
    signal?.throwIfAborted();
    const record = await readPluginPackage(folder);
    if (request.operation === 'inspect') return { status: 'inspected', record };
    const errors = record.diagnostics.filter((item) => item.level === 'error');
    if (errors.length) return { status: 'invalid', record };
    if (!NAME.test(record.name)) throw new Error('Plugin name is not safe to store.');
    const target = join(store, record.name, record.digest);
    if (!(await exists(target))) {
      // Copy beside the target, check the copy is byte-identical, then publish it in one rename.
      const staging = join(store, record.name, `.staging-${record.digest}-${process.pid}`);
      await mkdir(join(store, record.name), { recursive: true });
      await rm(staging, { recursive: true, force: true });
      await cp(folder, staging, { recursive: true, verbatimSymlinks: true, filter: (path) => !SKIP.has(path.split('/').at(-1)) });
      const copied = await readPluginPackage(staging);
      if (copied.digest !== record.digest) { await rm(staging, { recursive: true, force: true }); throw new Error('Plugin changed while it was being installed. Try again.'); }
      await rename(staging, target).catch(async (error) => { await rm(staging, { recursive: true, force: true }); if (!(await exists(target))) throw error; });
    }
    return { status: 'installed', record, path: target };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Reads the marketplace.json of a catalog in a runner folder or a git repository. */
async function catalog(request, signal) {
  const source = request.source ?? {};
  const scratch = await mkdtemp(join(tmpdir(), 'convoy-catalog-'));
  try {
    let folder;
    if (source.kind === 'path') {
      if (typeof source.path !== 'string' || !isAbsolute(source.path)) throw new Error('A catalog folder must be an absolute path on the runner.');
      folder = join(source.path, subdirectory(source.subdirectory));
    } else if (source.kind === 'git') {
      await clone(source, join(scratch, 'repo'), signal);
      folder = join(scratch, 'repo', subdirectory(source.subdirectory));
    } else throw new Error('A catalog is a runner folder or a git URL.');
    return { status: 'read', catalog: await readCatalog(folder, source) };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function exists(path) {
  try { await stat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function revisionPath(request, store) {
  if (!NAME.test(request.name ?? '') || !DIGEST.test(request.digest ?? '')) throw new Error('Invalid plugin revision.');
  return join(store, request.name, request.digest);
}

/** Lists the tools of every MCP server in a pinned revision; a server that fails is reported, not fatal. */
async function mcpTools(request, store, signal) {
  const path = revisionPath(request, store);
  const record = await readPluginPackage(path);
  if (record.digest !== request.digest) return { status: 'changed' };
  const servers = {};
  for (const [id, server] of Object.entries(record.mcpServers)) {
    try { servers[id] = { tools: await pluginMcp({ path, data: pluginDataPath(store, request.name), server, operation: 'tools', token: request.tokens?.[id], sandboxed: request.sandboxed === true }, signal) }; }
    catch (error) { servers[id] = { error: error.message }; }
  }
  return { status: 'listed', servers };
}

async function mcpRequest(request, store, signal) {
  const path = revisionPath(request, store);
  const record = await readPluginPackage(path);
  if (record.digest !== request.digest) throw new Error('The pinned plugin changed on this runner; add it again.');
  const server = Object.hasOwn(record.mcpServers, request.server) ? record.mcpServers[request.server] : undefined;
  const base = { path, data: pluginDataPath(store, request.name), server, token: request.token, sandboxed: request.sandboxed === true };
  if (request.operation === 'resource') {
    // Only widgets: a plugin's pages, never its other resources.
    if (typeof request.uri !== 'string' || !request.uri.startsWith('ui://') || request.uri.length > 2000) throw new Error('Widgets use ui:// addresses.');
    return pluginMcp({ ...base, operation: 'resource', uri: request.uri }, signal);
  }
  return pluginMcp({ ...base, operation: 'call', tool: request.tool, args: request.args, cwd: request.workingDirectory }, signal);
}

/** Runner entry point. Operations: inspect (read without storing), install, read (re-verify a pinned revision), remove, tools, call and resource (its MCP servers), hook, catalog. */
export async function pluginStore(request, signal, store = pluginStoreRoot()) {
  if (request?.operation === 'install' || request?.operation === 'inspect') return install(request, store, signal);
  if (request?.operation === 'read') {
    const path = revisionPath(request, store);
    if (!(await exists(path))) return { status: 'missing' };
    const record = await readPluginPackage(path);
    return record.digest === request.digest ? { status: 'current', record, path } : { status: 'changed', record, path };
  }
  if (request?.operation === 'tools') return mcpTools(request, store, signal);
  if (request?.operation === 'call' || request?.operation === 'resource') return mcpRequest(request, store, signal);
  if (request?.operation === 'catalog') return catalog(request, signal);
  if (request?.operation === 'hook') {
    const path = revisionPath(request, store);
    const record = await readPluginPackage(path);
    if (record.digest !== request.digest) throw new Error('The pinned plugin changed on this runner; add it again.');
    return runHooks({ path, data: pluginDataPath(store, request.name), hooks: record.hooks, event: String(request.event), input: request.input ?? {}, cwd: request.workingDirectory, sandboxed: request.sandboxed === true }, signal);
  }
  if (request?.operation === 'remove') {
    await rm(revisionPath(request, store), { recursive: true, force: true });
    // Data outlives updates; it goes only when the plugin itself is removed.
    if (request.purgeData === true) await rm(pluginDataPath(store, request.name), { recursive: true, force: true });
    return { status: 'removed' };
  }
  throw new Error('Unknown plugin store operation.');
}
