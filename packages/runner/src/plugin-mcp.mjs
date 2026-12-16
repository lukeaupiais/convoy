import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sandboxCommand } from './plugin-sandbox.mjs';

/**
 * A minimal MCP client for the servers a plugin brings. The server's command
 * or URL is always read from the pinned plugin on disk, never from the
 * request, so the daemon can only start what the installed plugin declares.
 * Each call opens a fresh connection: initialize, one request, close.
 */

const PROTOCOL = '2025-06-18';
const PASS_THROUGH = ['PATH', 'HOME', 'LANG', 'TERM', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS'];
const MAX_OUTPUT = 4 * 1024 * 1024;

/** Replaces ${PLUGIN_ROOT}, ${PLUGIN_DATA} and ${NAME} (from env); a name with no value is an error. */
export function expand(value, vars) {
  if (typeof value === 'string')
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_.]*)(?::-([^}]*))?\}/g, (whole, name, fallback) => {
      if (vars[name] !== undefined) return vars[name];
      if (fallback !== undefined) return fallback;
      throw new Error(`Set ${name} on the runner to use this MCP server.`);
    });
  if (Array.isArray(value)) return value.map((item) => expand(item, vars));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expand(item, vars)]));
  return value;
}

/** The command, arguments and environment a stdio server starts with; contained when the plugin is sandboxed. */
async function stdioLaunch(server, vars, cwd, sandboxed) {
  const env = {};
  for (const name of PASS_THROUGH) if (process.env[name]) env[name] = process.env[name];
  Object.assign(env, expand(server.env ?? {}, vars), { PLUGIN_ROOT: vars.PLUGIN_ROOT, PLUGIN_DATA: vars.PLUGIN_DATA, CLAUDE_PLUGIN_ROOT: vars.PLUGIN_ROOT, CLAUDE_PLUGIN_DATA: vars.PLUGIN_DATA });
  const launch = { command: expand(server.command, vars), args: expand(server.args ?? [], vars), env };
  return sandboxed ? sandboxCommand({ ...launch, cwd, root: vars.PLUGIN_ROOT, data: vars.PLUGIN_DATA }) : launch;
}

function stdioSession({ command, args, env }, cwd, signal) {
  const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], signal });
  const pending = new Map();
  let buffer = '';
  let stderr = '';
  let failure;
  const fail = (error) => {
    failure ??= error;
    for (const { reject } of pending.values()) reject(failure);
    pending.clear();
  };
  child.on('error', fail);
  child.on('exit', (code) => fail(new Error(`MCP server exited (${code ?? 'signal'})${stderr.trim() ? `: ${stderr.trim().split('\n').at(-1)}` : ''}`)));
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    if (buffer.length > MAX_OUTPUT) return fail(new Error('MCP server sent too much output.'));
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message ?? 'MCP error'));
      else waiter.resolve(message.result);
    }
  });
  let id = 0;
  return {
    request(method, params) {
      if (failure) return Promise.reject(failure);
      const current = ++id;
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: current, method, params })}\n`);
      return new Promise((resolve, reject) => pending.set(current, { resolve, reject }));
    },
    notify(method) { if (!failure) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`); },
    close() { child.stdin.end(); child.kill(); },
  };
}

function httpSession(server, vars, signal, token) {
  const url = expand(server.url, vars);
  if (!/^https?:\/\//.test(url)) throw new Error('MCP server URLs must be http(s).');
  // A person's sign-in, from Convoy, wins over any Authorization header the plugin set.
  const headers = { ...expand(server.headers ?? {}, vars), ...(token ? { authorization: `Bearer ${token}` } : {}) };
  let sessionId;
  let id = 0;
  async function post(body) {
    const response = await fetch(url, {
      method: 'POST',
      signal,
      headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, ...(sessionId ? { 'mcp-session-id': sessionId } : {}) },
      body: JSON.stringify(body),
    });
    if (response.status === 401) throw Object.assign(new Error(token ? 'The sign-in to this plugin expired or was revoked. Connect it again.' : 'Connect this plugin first: it needs you to sign in.'), { code: 'PLUGIN_SIGN_IN' });
    if (!response.ok) throw new Error(`MCP server answered ${response.status}.`);
    sessionId = response.headers.get('mcp-session-id') ?? sessionId;
    if (body.id === undefined) return undefined;
    const text = await response.text();
    if (text.length > MAX_OUTPUT) throw new Error('MCP server sent too much output.');
    const messages = (response.headers.get('content-type') ?? '').includes('text/event-stream')
      ? text.split('\n').filter((line) => line.startsWith('data:')).map((line) => JSON.parse(line.slice(5)))
      : [JSON.parse(text)];
    const message = messages.find((value) => value.id === body.id);
    if (!message) throw new Error('MCP server sent no answer.');
    if (message.error) throw new Error(message.error.message ?? 'MCP error');
    return message.result;
  }
  return {
    request: (method, params) => post({ jsonrpc: '2.0', id: ++id, method, params }),
    notify: (method) => post({ jsonrpc: '2.0', method }),
    close() {},
  };
}

/**
 * Runs one request against a plugin's MCP server. `operation` is `tools` (list), `call`, or `resource` (read a ui:// widget).
 * `sandboxed` contains a stdio server (see plugin-sandbox.mjs); a remote server runs elsewhere and is unaffected.
 */
export async function pluginMcp({ path, data, server, operation, tool, args, uri, cwd, token, sandboxed = false }, signal, timeout = 90000) {
  if (!server?.command && !server?.url) throw new Error('This plugin has no such MCP server.');
  await mkdir(data, { recursive: true });
  const vars = { ...process.env, PLUGIN_ROOT: path, PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: path, CLAUDE_PLUGIN_DATA: data };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('MCP server timed out.')), timeout);
  const stop = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', stop, { once: true });
  const folder = cwd ?? path ?? tmpdir();
  const launch = server.command ? await stdioLaunch(server, vars, folder, sandboxed) : undefined;
  const session = launch ? stdioSession(launch, folder, controller.signal) : httpSession(server, vars, controller.signal, token);
  try {
    const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason ?? new Error('Stopped')), { once: true }));
    const run = async () => {
      await session.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'convoy', version: '1' } });
      await session.notify('notifications/initialized');
      if (operation === 'tools') {
        const tools = [];
        let cursor;
        do {
          const page = await session.request('tools/list', cursor ? { cursor } : {});
          tools.push(...(page?.tools ?? []));
          cursor = page?.nextCursor;
        } while (cursor && tools.length < 200);
        return tools.slice(0, 200).map(({ name, title, description, inputSchema, annotations, _meta }) => ({ name, title, description, inputSchema, annotations, _meta }));
      }
      if (operation === 'call') return session.request('tools/call', { name: tool, arguments: args ?? {} });
      if (operation === 'resource') return session.request('resources/read', { uri });
      throw new Error('Unknown MCP operation.');
    };
    return await Promise.race([run(), aborted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    session.close();
  }
}

export const pluginDataPath = (store, name) => join(store, name, '.data');
