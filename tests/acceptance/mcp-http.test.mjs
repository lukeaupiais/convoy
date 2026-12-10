import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createApp } from '../../apps/daemon/src/http/app.mjs';
import { createConnectorAuth } from '../../apps/daemon/src/modules/identity/index.mjs';

async function start(t, { identitySessions, access } = {}) {
  const calls = [];
  const runtime = {
    snapshot: async (_id, client, principal) => {
      calls.push({ kind: 'snapshot', client, principal });
      return {
        currentUser: { id: 'u1', displayName: 'Luke' },
        projects: [{ id: 'p1', name: 'Convoy', workTypes: [] }],
        boards: [],
        tickets: [
          {
            id: 1,
            projectId: 'p1',
            title: 'Fix login',
            description: '',
            status: 'Backlog',
            revision: 1,
          },
        ],
      };
    },
    command: async (input, principal) => {
      calls.push({ kind: 'command', input, principal });
      return { id: 'c1', ticketId: input.ticketId, at: 'now' };
    },
    close: async () => {},
    aiAppAccess: () => new Map([['p1', 'write']]),
  };
  const app = createApp({
    runtime,
    auth: { status: async () => ({ connected: false }) },
    identitySessions,
    access: access ?? { host: /^127\.0\.0\.1:\d+$/, origin: /^http:\/\/127\.0\.0\.1:\d+$/ },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const url = `http://127.0.0.1:${app.address().port}/mcp`;
  const post = (message, headers = {}) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(message),
    });
  return { url, post, calls };
}

test('MCP over HTTP answers JSON-RPC statelessly', async (t) => {
  const { url, post, calls } = await start(t);
  const init = await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25' },
  });
  assert.equal(init.status, 200);
  assert.equal((await init.json()).result.serverInfo.name, 'convoy');
  const note = await post(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { 'Content-Type': 'application/json; charset=utf-8' },
  );
  assert.equal(note.status, 202);
  const found = await (
    await post(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'search_tickets', arguments: { text: 'login' } },
      },
      { 'MCP-Protocol-Version': '2025-11-25' },
    )
  ).json();
  assert.equal(found.result.structuredContent.tickets[0].id, 1);
  await post({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'add_comment', arguments: { ticketId: 1, body: 'Hi' } },
  });
  const command = calls.find((call) => call.kind === 'command');
  assert.equal(command.input.action, 'addTicketComment');
  assert.equal(command.input.client, 'mcp-connector');
  assert.equal(
    (
      await post(
        { jsonrpc: '2.0', id: 4, method: 'tools/list' },
        { 'MCP-Protocol-Version': '1999-01-01' },
      )
    ).status,
    400,
  );
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await post('{', { 'Content-Type': 'text/plain' })).status, 415);
});

test('MCP over HTTP needs a login where the deployment does, and runs as that principal', async (t) => {
  const principal = { kind: 'user', userId: 'u1' };
  const { url, post, calls } = await start(t, {
    access: {
      host: /^127\.0\.0\.1:\d+$/,
      origin: /^http:\/\/127\.0\.0\.1:\d+$/,
      requireAuthentication: true,
    },
    identitySessions: {
      authenticate: async (credential) => {
        if (credential === 'app-token') return { principal, session: { scope: 'mcp:read' } };
        if (credential !== 'good-token') throw new Error('bad');
        return { principal };
      },
    },
  });
  const message = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'list_projects', arguments: {} },
  };
  assert.equal((await post(message)).status, 401);
  assert.equal((await post(message, { Authorization: 'Bearer wrong' })).status, 401);
  const ok = await post(message, { Authorization: 'Bearer good-token' });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0].principal, principal);

  // A token issued to an AI app works on /mcp and nowhere else.
  assert.equal((await post(message, { Authorization: 'Bearer app-token' })).status, 200);
  const api = await fetch(url.replace('/mcp', '/api/runtime'), {
    headers: { Authorization: 'Bearer app-token' },
  });
  assert.equal(api.status, 403);
});

test('a public deployment signs AI apps in on its own origin', async (t) => {
  const origin = 'https://convoy.example.com';
  const auth = {
    registerClient: async () => ({ client_id: 'cnc_1' }),
    token: async () => {
      throw Object.assign(new Error('No.'), { oauth: 'unsupported_grant_type' });
    },
  };
  const app = createApp({
    runtime: { snapshot: async () => ({}), command: async () => ({}), close: async () => {} },
    auth: { status: async () => ({ connected: false }) },
    identitySessions: {
      authenticate: async () => {
        throw new Error('bad');
      },
    },
    access: {
      host: /^127\.0\.0\.1:\d+$/,
      origin: /^https:\/\/convoy\.example\.com$/,
      requireAuthentication: true,
    },
    connector: { origin, auth },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const metadata = await fetch(`${base}/.well-known/oauth-protected-resource/mcp`);
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).resource, `${origin}/mcp`);
  const server = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(server.registration_endpoint, `${origin}/oauth/register`);
  const registered = await fetch(`${base}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }),
  });
  assert.equal(registered.status, 201);
  const token = await fetch(`${base}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=password',
  });
  assert.equal(token.status, 400);
  assert.equal((await token.json()).error, 'unsupported_grant_type');
  const mcp = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(mcp.status, 401);
  assert.match(
    mcp.headers.get('www-authenticate'),
    /resource_metadata="https:\/\/convoy\.example\.com\//,
  );
  assert.equal((await fetch(`${base}/api/runtime`)).status, 401);
});

test('a person signed in to Convoy approves an AI app with one click', async (t) => {
  const origin = 'https://convoy.example.com';
  const sessions = [];
  const auth = createConnectorAuth({
    state: { identity: {} },
    identity: {
      async openDeviceSession({ userId, scope }) {
        sessions.push({ userId, scope });
        return { session: { id: `dvs_${sessions.length}` }, credential: `dvc_${sessions.length}` };
      },
      async revokeDeviceSession() {},
    },
  });
  const app = createApp({
    runtime: { snapshot: async () => ({}), command: async () => ({}), close: async () => {} },
    auth: { status: async () => ({ connected: false }) },
    identitySessions: {
      authenticate: async (credential) => {
        if (credential !== 'dvc_luke') throw new Error('bad');
        return { principal: { kind: 'user', userId: 'u1' }, session: {} };
      },
      userName: (id) => (id === 'u1' ? 'Luke' : undefined),
    },
    access: {
      host: /^127\.0\.0\.1:\d+$/,
      origin: /^https:\/\/convoy\.example\.com$/,
      requireAuthentication: true,
    },
    connector: { origin, auth },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const { client_id } = await (
    await fetch(`${base}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }),
    })
  ).json();
  const verifier = 'q'.repeat(60);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  const cookie = { Cookie: 'convoy_session=dvc_luke' };

  const first = await (await fetch(`${base}/oauth/authorize?${params}`)).text();
  assert.match(first, /http-equiv="refresh"[^>]*same_site=1/);
  const signedOut = await (await fetch(`${base}/oauth/authorize?${params}&same_site=1`)).text();
  assert.match(signedOut, /Sign in to Convoy<\/a>/);
  assert.match(signedOut, /name="connection_code"/);
  const signedIn = await fetch(`${base}/oauth/authorize?${params}`, { headers: cookie });
  const html = await signedIn.text();
  assert.match(html, /signed in to Convoy as <strong>Luke<\/strong>/);
  assert.doesNotMatch(html, /connection_code/);
  assert.match(
    signedIn.headers.get('content-security-policy'),
    /form-action 'self' https:\/\/claude\.ai;/,
  );

  const approve = (headers) =>
    fetch(`${base}/oauth/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...cookie, ...headers },
      body: new URLSearchParams({
        ...Object.fromEntries(params),
        approver: 'session',
        access: 'read',
        decision: 'allow',
      }),
    });
  assert.equal((await approve({})).status, 403);
  const allowed = await approve({ Origin: origin });
  assert.equal(allowed.status, 302);
  const code = new URL(allowed.headers.get('location')).searchParams.get('code');
  const tokens = await auth.token({
    grant_type: 'authorization_code',
    code,
    client_id,
    redirect_uri: redirect,
    code_verifier: verifier,
  });
  assert.equal(tokens.token_type, 'Bearer');
  assert.deepEqual(sessions.at(-1), { userId: 'u1', scope: 'mcp:read' });
});
