import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { createSecretSealer } from '../../apps/daemon/src/adapters/auth/secret-sealer.mjs';
import { pluginStore } from '../../packages/runner/src/index.mjs';

/** A remote MCP server that, like Gmail's, lists tools to anyone but answers calls only when signed in. */
async function mailServer(t, { registration = true } = {}) {
  const seen = { challenge: undefined, registered: 0, tokens: [] };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = (status, value) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (request.url === '/.well-known/oauth-protected-resource/mcp') return send(200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
    if (request.url === '/.well-known/oauth-authorization-server') return send(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, ...(registration ? { registration_endpoint: `${origin}/register` } : {}) });
    if (request.url === '/register') { seen.registered++; return send(201, { client_id: 'registered-client' }); }
    if (request.url === '/token') {
      const form = new URLSearchParams(body);
      seen.tokens.push(Object.fromEntries(form));
      if (form.get('grant_type') === 'authorization_code') {
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (form.get('code') !== 'good-code' || challenge !== seen.challenge) return send(400, { error: 'invalid_grant' });
        return send(200, { access_token: 'first', refresh_token: 'refresh-1', expires_in: 1 });
      }
      if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'refresh-1') return send(200, { access_token: 'second', expires_in: 3600 });
      return send(400, { error: 'invalid_grant' });
    }
    if (request.url === '/mcp') {
      const message = JSON.parse(body);
      if (message.id === undefined) return response.writeHead(202).end();
      const signedIn = ['Bearer first', 'Bearer second'].includes(request.headers.authorization);
      if (['tools/call', 'resources/read'].includes(message.method) && !signedIn) return response.writeHead(401).end();
      const result = message.method === 'tools/list'
        ? { tools: [{ name: 'inbox', inputSchema: { type: 'object' }, _meta: { ui: { resourceUri: 'ui://mail/inbox' } } }] }
        : message.method === 'resources/read'
          ? { contents: [{ uri: 'ui://mail/inbox', mimeType: 'text/html;profile=mcp-app', text: '<p>inbox</p>' }] }
          : message.method === 'tools/call'
            ? { content: [{ type: 'text', text: request.headers.authorization }] }
            : { protocolVersion: '2025-06-18', capabilities: {} };
      return send(200, { jsonrpc: '2.0', id: message.id, result });
    }
    response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, origin: `http://127.0.0.1:${server.address().port}`, seen };
}

async function setup(t, mail, extra = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-plugin-sign-in-'));
  const repository = join(directory, 'repository'), store = join(directory, 'store'), plugin = join(directory, 'mail');
  await mkdir(repository);
  const files = {
    '.claude-plugin/plugin.json': JSON.stringify({ name: 'mail', version: '1.0.0', extensions: { 'dev.convoy': { surfaces: { ticket: { tool: 'inbox', title: 'Mail' } } } } }),
    '.mcp.json': JSON.stringify({ mcpServers: { mail: { type: 'http', url: mail.url, scopes: ['mail.read'], oauth: { client_id: '<MAIL_CLIENT_ID>' } } } }),
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(plugin, path)), { recursive: true });
    await writeFile(join(plugin, path), content);
  }
  const runners = {
    pluginStore: async (_runner, request, signal) => pluginStore(request, signal, store),
    executionIdentity: async () => `uid:${userInfo().uid}`,
    close: async () => {},
    execute: async (_runner, request) => {
      if (request.action === 'probe') return { repository, tools: ['read_file'], shell: false, executionIdentity: `uid:${userInfo().uid}` };
      if (request.action === 'diff') return { digest: 'unchanged' };
      throw new Error(`Unexpected execution ${request.action}`);
    },
  };
  const runtime = await createRuntime({ directory: join(directory, 'state'), runners, secretSealer: await createSecretSealer(join(directory, 'credentials')), models: [{ id: 'test-model' }], auth: { token: async () => 'token', status: async () => ({ connected: true }) }, generate: async function* () {}, ...extra });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  const act = (action, args = {}) => runtime.command({ action, client: 'sign-in-test-client', ...args });
  await act('registerRunner', { name: 'Plugin host', repository, kind: 'local' });
  const snapshot = () => runtime.snapshot();
  const runner = (await snapshot()).runners[0];
  const project = (await snapshot()).projects[0];

  return { act, snapshot, runner, project, plugin };
}

test('each person signs in to a plugin’s remote server, and Convoy sends and refreshes their token', async (t) => {
  const mail = await mailServer(t);
  const { act, snapshot, runner, project, plugin } = await setup(t, mail);
  const installed = await act('installPlugin', { runnerId: runner.id, source: { kind: 'path', path: plugin }, trusted: true });
  assert.deepEqual(installed.remoteServers, { mail: { url: mail.url, scopes: ['mail.read'] } });
  assert.equal(installed.remoteOAuth, undefined, 'the shipped app identity stays on the daemon');
  assert.deepEqual((await snapshot()).pluginSignIns[installed.id], { mail: { connected: false, clientConfigured: false, sharedSignIn: false } });
  const ticket = await act('createTicket', { requestId: 'mail', projectId: project.id, title: 'Reply to Ada', status: 'New' });
  await assert.rejects(act('openPluginSurface', { pluginId: installed.id, ticketId: ticket.id }), /Connect mail first/);

  // The placeholder client ID isn't used; the server registers Convoy instead.
  const started = new URL((await act('startPluginSignIn', { pluginId: installed.id, server: 'mail', origin: 'http://127.0.0.1:5173' })).url);
  assert.equal(started.searchParams.get('client_id'), 'registered-client');
  assert.equal(started.searchParams.get('redirect_uri'), 'http://127.0.0.1:5173/');
  assert.equal(started.searchParams.get('scope'), 'mail.read');
  assert.equal(started.searchParams.get('code_challenge_method'), 'S256');
  mail.seen.challenge = started.searchParams.get('code_challenge');
  await assert.rejects(act('finishPluginSignIn', { state: started.searchParams.get('state'), code: 'bad-code' }), /invalid_grant/);
  await assert.rejects(act('finishPluginSignIn', { state: started.searchParams.get('state'), code: 'good-code' }), /expired/, 'a sign-in can be finished once');

  const again = new URL((await act('startPluginSignIn', { pluginId: installed.id, server: 'mail', origin: 'http://127.0.0.1:5173' })).url);
  mail.seen.challenge = again.searchParams.get('code_challenge');
  assert.deepEqual(await act('finishPluginSignIn', { state: again.searchParams.get('state'), code: 'good-code' }), { pluginId: installed.id, server: 'mail', connected: true });
  assert.equal(mail.seen.registered, 1, 'the registered app is reused');
  assert.equal((await snapshot()).pluginSignIns[installed.id].mail.connected, true);

  // The first token expires at once, so the call refreshes it and sends the new one.
  const widget = await act('openPluginSurface', { pluginId: installed.id, ticketId: ticket.id });
  assert.equal(widget.html, '<p>inbox</p>');
  assert.equal(widget.result.content[0].text, 'Bearer second');
  assert.equal(mail.seen.tokens.at(-1).grant_type, 'refresh_token');

  await act('setPluginSignInClient', { pluginId: installed.id, server: 'mail', clientId: 'workspace-app', clientSecret: 'shh' });
  assert.equal((await snapshot()).pluginSignIns[installed.id].mail.clientConfigured, true);
  const configured = new URL((await act('startPluginSignIn', { pluginId: installed.id, server: 'mail', origin: 'http://127.0.0.1:5173' })).url);
  assert.equal(configured.searchParams.get('client_id'), 'workspace-app');

  await act('disconnectPluginSignIn', { pluginId: installed.id, server: 'mail' });
  assert.equal((await snapshot()).pluginSignIns[installed.id].mail.connected, false);
  await assert.rejects(act('openPluginSurface', { pluginId: installed.id, ticketId: ticket.id }), /Connect mail first/);
});

/** Convoy's shared sign-in relay, faked: it serves the mail server's issuer and adds a secret on the way. */
async function relayServer(t, mail) {
  const seen = { tokens: [] };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (request.url === '/providers')
      return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ providers: [{ issuer: mail.origin, authorization_endpoint: `${origin}/mail/authorize`, token_endpoint: `${origin}/mail/token` }] }));
    if (request.url === '/mail/token') {
      seen.tokens.push(Object.fromEntries(new URLSearchParams(body)));
      const forwarded = await fetch(`${mail.origin}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `${body}&client_secret=shared` });
      return response.writeHead(forwarded.status, { 'content-type': 'application/json' }).end(await forwarded.text());
    }
    response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { origin: `http://127.0.0.1:${server.address().port}`, seen };
}

test('a server that lets no app register signs in through the shared relay, with no workspace setup', async (t) => {
  const mail = await mailServer(t, { registration: false });
  const relay = await relayServer(t, mail);
  const { act, snapshot, runner, plugin } = await setup(t, mail, { signInRelay: `${relay.origin}/` });
  const installed = await act('installPlugin', { runnerId: runner.id, source: { kind: 'path', path: plugin }, trusted: true });

  const started = new URL((await act('startPluginSignIn', { pluginId: installed.id, server: 'mail', origin: 'http://127.0.0.1:5173' })).url);
  assert.equal(started.origin + started.pathname, `${relay.origin}/mail/authorize`);
  assert.equal(started.searchParams.get('client_id'), 'convoy');
  assert.equal(started.searchParams.get('redirect_uri'), 'http://127.0.0.1:5173/');
  assert.equal(mail.seen.registered, 0);
  mail.seen.challenge = started.searchParams.get('code_challenge');
  await act('finishPluginSignIn', { state: started.searchParams.get('state'), code: 'good-code' });
  assert.equal(relay.seen.tokens[0].grant_type, 'authorization_code');
  assert.equal(mail.seen.tokens[0].client_secret, 'shared', 'the relay, not Convoy, holds the secret');
  assert.deepEqual((await snapshot()).pluginSignIns[installed.id].mail, { connected: true, connectedAt: (await snapshot()).pluginSignIns[installed.id].mail.connectedAt, clientConfigured: false, sharedSignIn: true });

  // Refreshing goes through the relay too.
  const ticket = await act('createTicket', { requestId: 'relay-mail', projectId: (await snapshot()).projects[0].id, title: 'Reply to Grace', status: 'New' });
  const widget = await act('openPluginSurface', { pluginId: installed.id, ticketId: ticket.id });
  assert.equal(widget.result.content[0].text, 'Bearer second');
  assert.equal(relay.seen.tokens.at(-1).grant_type, 'refresh_token');
});
