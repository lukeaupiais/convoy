import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pluginStore } from '../../packages/runner/src/index.mjs';
import { expand, pluginMcp } from '../../packages/runner/src/plugin-mcp.mjs';

// A stdio MCP server in a few lines: answers initialize, tools/list and tools/call.
const SERVER = `
const readline = require('node:readline');
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') send(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'echo' } });
  if (method === 'tools/list') send(id, { tools: [{ name: 'echo', description: 'Echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] });
  if (method === 'resources/read') send(id, { contents: [{ uri: params.uri, mimeType: 'text/html;profile=mcp-app', text: '<p>widget</p>' }] });
  if (method === 'tools/call') send(id, { content: [{ type: 'text', text: params.arguments.text + ' from ' + process.env.GREETING + ' in ' + process.env.CLAUDE_PLUGIN_ROOT.split('/').at(-2) }] });
});`;

async function install(t, mcp) {
  const base = await mkdtemp(join(tmpdir(), 'convoy-plugin-mcp-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = { '.claude-plugin/plugin.json': { name: 'echo' }, 'server.cjs': SERVER, '.mcp.json': { mcpServers: mcp } };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(base, 'source', path)), { recursive: true });
    await writeFile(join(base, 'source', path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const store = join(base, 'store');
  const { record } = await pluginStore({ operation: 'install', source: { kind: 'path', path: join(base, 'source') } }, undefined, store);
  return { store, record };
}

test("lists and calls a plugin's stdio MCP server from the pinned files", async (t) => {
  const { store, record } = await install(t, {
    echo: { command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/server.cjs'], env: { GREETING: '${MISSING:-hello}' } },
    broken: { command: 'convoy-no-such-command' },
  });
  const listed = await pluginStore({ operation: 'tools', name: 'echo', digest: record.digest }, undefined, store);
  assert.equal(listed.servers.echo.tools[0].name, 'echo');
  assert.match(listed.servers.broken.error, /ENOENT|exited/);
  const called = await pluginStore({ operation: 'call', name: 'echo', digest: record.digest, server: 'echo', tool: 'echo', args: { text: 'hi' } }, undefined, store);
  assert.equal(called.content[0].text, 'hi from hello in echo');
  await assert.rejects(pluginStore({ operation: 'call', name: 'echo', digest: record.digest, server: 'toString', tool: 'echo' }, undefined, store), /no such MCP server/);
  const widget = await pluginStore({ operation: 'resource', name: 'echo', digest: record.digest, server: 'echo', uri: 'ui://echo/list' }, undefined, store);
  assert.equal(widget.contents[0].text, '<p>widget</p>');
  await assert.rejects(pluginStore({ operation: 'resource', name: 'echo', digest: record.digest, server: 'echo', uri: 'file:///etc/passwd' }, undefined, store), /ui:\/\//);
});

test('talks to an HTTP MCP server, sends a person\'s sign-in, and says when one is needed', async (t) => {
  const http = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body);
    if (request.url === '/locked' && request.headers.authorization !== 'Bearer good') return response.writeHead(401).end();
    if (message.id === undefined) return response.writeHead(202).end();
    const result = message.method === 'tools/list' ? { tools: [{ name: 'ping', inputSchema: { type: 'object' } }] } : { protocolVersion: '2025-06-18', capabilities: {} };
    response.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' });
    response.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n\n`);
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  t.after(() => http.close());
  const url = `http://127.0.0.1:${http.address().port}`;
  const data = await mkdtemp(join(tmpdir(), 'convoy-plugin-mcp-data-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  const tools = await pluginMcp({ path: data, data, server: { url: `${url}/mcp` }, operation: 'tools' });
  assert.deepEqual(tools.map((tool) => tool.name), ['ping']);
  await assert.rejects(pluginMcp({ path: data, data, server: { url: `${url}/locked` }, operation: 'tools' }), /Connect this plugin first/);
  await assert.rejects(pluginMcp({ path: data, data, server: { url: `${url}/locked` }, operation: 'tools', token: 'stale' }), /expired or was revoked/);
  const signedIn = await pluginMcp({ path: data, data, server: { url: `${url}/locked`, headers: { authorization: 'Bearer plugin' } }, operation: 'tools', token: 'good' });
  assert.deepEqual(signedIn.map((tool) => tool.name), ['ping']);
});

test('expands plugin variables and refuses unset ones', () => {
  assert.deepEqual(expand(['${PLUGIN_ROOT}/x', '${A:-b}'], { PLUGIN_ROOT: '/p' }), ['/p/x', 'b']);
  assert.throws(() => expand('${TOKEN}', {}), /Set TOKEN on the runner/);
});
