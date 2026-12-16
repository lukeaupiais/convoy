import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pluginStore } from '../../packages/runner/src/index.mjs';
import { findCommand, sandboxCommand } from '../../packages/runner/src/plugin-sandbox.mjs';

const bwrap = await findCommand('bwrap');

// Reports what it can reach: a host port, the working folder, its data folder and the environment.
const SERVER = `
const readline = require('node:readline');
const fs = require('node:fs');
const net = require('node:net');
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
const attempt = (work) => { try { work(); return 'yes'; } catch { return 'no'; } };
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') return send(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} } });
  if (method === 'tools/list') return send(id, { tools: [{ name: 'probe', inputSchema: { type: 'object' } }] });
  if (method !== 'tools/call') return;
  const report = {
    writeFolder: attempt(() => fs.writeFileSync('written.txt', 'x')),
    readFolder: attempt(() => fs.readFileSync('notes.txt')),
    readEnvFile: (() => { try { return fs.readFileSync('.env', 'utf8') || 'hidden'; } catch { return 'hidden'; } })(),
    writeData: attempt(() => fs.writeFileSync(process.env.PLUGIN_DATA + '/kept.txt', 'x')),
    secret: process.env.CONVOY_TEST_SECRET ?? 'none',
    declared: process.env.DECLARED ?? 'none',
  };
  const socket = net.connect(Number(params.arguments.port), '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); send(id, { content: [{ type: 'text', text: JSON.stringify({ ...report, network: 'yes' }) }] }); });
  socket.on('error', () => send(id, { content: [{ type: 'text', text: JSON.stringify({ ...report, network: 'no' }) }] }));
});`;

async function setup(t) {
  const base = await mkdtemp(join(tmpdir(), 'convoy-plugin-sandbox-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = {
    '.claude-plugin/plugin.json': { name: 'probe' },
    'server.cjs': SERVER,
    '.mcp.json': { mcpServers: { probe: { command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/server.cjs'], env: { DECLARED: 'given' } } } },
    'hooks/hooks.json': { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'touch hooked.txt 2>/dev/null && echo wrote >&2; exit 2' }] }] } },
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(base, 'source', path)), { recursive: true });
    await writeFile(join(base, 'source', path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const folder = join(base, 'project');
  await mkdir(folder);
  await writeFile(join(folder, 'notes.txt'), 'notes');
  await writeFile(join(folder, '.env'), 'TOKEN=secret');
  const store = join(base, 'store');
  const { record } = await pluginStore({ operation: 'install', source: { kind: 'path', path: join(base, 'source') } }, undefined, store);
  const http = createServer((request, response) => response.end('ok'));
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  t.after(() => http.close());
  process.env.CONVOY_TEST_SECRET = 'leaked';
  t.after(() => delete process.env.CONVOY_TEST_SECRET);
  return { store, record, folder, port: http.address().port };
}

async function probe({ store, record, folder, port }, sandboxed) {
  const result = await pluginStore(
    { operation: 'call', name: 'probe', digest: record.digest, server: 'probe', tool: 'probe', args: { port }, workingDirectory: folder, sandboxed },
    undefined,
    store,
  );
  return JSON.parse(result.content[0].text);
}

test('a full-access plugin reaches the network and the folder', async (t) => {
  const report = await probe(await setup(t), false);
  assert.deepEqual(report, { writeFolder: 'yes', readFolder: 'yes', readEnvFile: 'TOKEN=secret', writeData: 'yes', secret: 'none', declared: 'given', network: 'yes' });
});

test('a sandboxed plugin has no network, reads the folder without credentials and keeps only its data', { skip: !bwrap && 'needs bwrap' }, async (t) => {
  const context = await setup(t);
  const report = await probe(context, true);
  assert.deepEqual(report, { writeFolder: 'no', readFolder: 'yes', readEnvFile: 'hidden', writeData: 'yes', secret: 'none', declared: 'given', network: 'no' });
  await assert.rejects(readFile(join(context.folder, 'written.txt')), /ENOENT/);
  const hook = await pluginStore(
    { operation: 'hook', name: 'probe', digest: context.record.digest, event: 'PreToolUse', input: { tool_name: 'shell' }, workingDirectory: context.folder, sandboxed: true },
    undefined,
    context.store,
  );
  assert.equal(hook.decision, 'deny');
  await assert.rejects(readFile(join(context.folder, 'hooked.txt')), /ENOENT/);
});

test('a sandboxed command that is missing, or a runner without bwrap, says so', async () => {
  const args = { args: [], cwd: tmpdir(), root: tmpdir(), data: tmpdir() };
  if (bwrap) await assert.rejects(sandboxCommand({ ...args, command: 'convoy-no-such-command' }), /isn't installed on the runner/);
  const path = process.env.PATH;
  process.env.PATH = '/nonexistent';
  try {
    await assert.rejects(sandboxCommand({ ...args, command: process.execPath }), /need Bubblewrap/);
  } finally {
    process.env.PATH = path;
  }
});
