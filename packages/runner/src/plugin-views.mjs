/**
 * Plugin views in Code: a web page a plugin serves from a process Convoy starts
 * (extensions.dev.convoy.code.views). The command is read from the pinned plugin on this
 * runner, never from the request; Convoy picks a free loopback port for ${port} and gives
 * the folder as ${workspaceFolder}. One process runs per folder and view, as the person,
 * and stops after a while unused or when its folder is done with it.
 */
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createServer, connect } from 'node:net';
import { loopbackFetch } from './code-preview.mjs';
import { expand } from './plugin-mcp.mjs';
import { pinnedPlugin } from './plugin-revision.mjs';

const START_MS = 30_000;
const IDLE_MS = 15 * 60_000;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const answers = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });

export class PluginViewSupervisor {
  constructor({ idleMs = IDLE_MS, startMs = START_MS } = {}) {
    this.views = new Map();
    this.idleMs = idleMs;
    this.startMs = startMs;
    this.sweep = setInterval(() => this.stopIdle(), Math.min(idleMs, 60_000));
    this.sweep.unref?.();
  }
  key(root, { name, digest, view }) {
    return `${root}\n${name}\n${digest}\n${view}`;
  }
  /** Starts the view for this folder, or returns the one already running; resolves once its port answers. */
  async start(root, plugin, env, store) {
    const key = this.key(root, plugin);
    const running = this.views.get(key);
    if (running && running.state !== 'exited') return running.ready;
    const { path, data, record } = await pinnedPlugin(plugin, store);
    const spec = record.code?.views?.find((item) => item.id === plugin.view);
    if (!spec) throw new Error('This plugin has no such view.');
    await mkdir(data, { recursive: true });
    const port = await freePort();
    const vars = { ...env, PLUGIN_ROOT: path, PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: path, CLAUDE_PLUGIN_DATA: data, port: String(port), workspaceFolder: root };
    const [command, ...args] = expand(spec.command, vars);
    const child = spawn(command, args, {
      cwd: root,
      env: { ...env, ...expand(spec.env ?? {}, vars), PLUGIN_ROOT: path, PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: path, CLAUDE_PLUGIN_DATA: data },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    const view = { key, port, child, state: 'starting', stderr: '', lastUsed: Date.now() };
    child.stderr.on('data', (chunk) => (view.stderr = (view.stderr + chunk).slice(-4000)));
    const exited = new Promise((resolve) => {
      child.on('error', (error) => ((view.stderr ||= error.message), resolve()));
      child.on('exit', () => resolve());
    });
    exited.then(() => {
      view.state = 'exited';
      if (this.views.get(key) === view) this.views.delete(key);
    });
    view.ready = (async () => {
      const deadline = Date.now() + this.startMs;
      while (Date.now() < deadline) {
        if (view.state === 'exited') break;
        if (await answers(port)) {
          view.state = 'running';
          return { port, path: spec.path, title: spec.title };
        }
        await Promise.race([new Promise((resolve) => setTimeout(resolve, 200)), exited]);
      }
      this.terminate(view);
      const said = view.stderr.trim().split('\n').at(-1);
      throw new Error(`${spec.title} didn’t start${said ? `: ${said}` : '.'}`);
    })();
    this.views.set(key, view);
    return view.ready;
  }
  /** Forwards one request to the running view, as an app preview is forwarded. */
  fetch(root, plugin, request, signal) {
    const view = this.views.get(this.key(root, plugin));
    if (!view || view.state !== 'running') throw new Error('This view stopped. Open it again.');
    view.lastUsed = Date.now();
    return loopbackFetch({ ...request, port: view.port }, signal);
  }
  stop(root, plugin) {
    const view = this.views.get(this.key(root, plugin));
    if (view) this.terminate(view);
    return { state: 'exited' };
  }
  terminate(view) {
    this.views.delete(view.key);
    if (view.state === 'exited') return;
    view.state = 'exited';
    view.child.kill('SIGTERM');
    setTimeout(() => view.child.kill('SIGKILL'), 3000).unref?.();
  }
  stopIdle(now = Date.now()) {
    for (const view of [...this.views.values()]) if (view.state === 'running' && now - view.lastUsed > this.idleMs) this.terminate(view);
  }
  close() {
    clearInterval(this.sweep);
    for (const view of [...this.views.values()]) this.terminate(view);
  }
}

/** The runner's plugin views, shared by every folder this process serves. */
export const pluginViews = new PluginViewSupervisor();

/**
 * The runner's plugin_view action: operation `start`, `fetch` or `stop`. A view runs as
 * the person, with full access, so it is only started for a folder they trusted.
 */
export async function pluginView(request, root, signal, { accessMode, env }) {
  const plugin = request.plugin ?? {};
  if (request.operation === 'stop') return pluginViews.stop(root, plugin);
  if (accessMode !== 'trusted') throw new Error('Trust this folder to open views from plugins.');
  if (request.operation === 'start') return pluginViews.start(root, plugin, env());
  if (request.operation === 'fetch') return pluginViews.fetch(root, plugin, request, signal);
  throw new Error('Unsupported plugin view operation.');
}
