import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { createConnectorApp } from '../../apps/daemon/src/http/app.mjs';
import { createConnectorAuth } from '../../apps/daemon/src/modules/identity/index.mjs';

test('AI apps sign in through OAuth and reach only MCP on the connector listener', async (t) => {
  const origin = 'https://convoy.example.ts.net';
  const credentials = new Map();
  const identity = {
    async openDeviceSession({ userId }) {
      const credential = `dvc_${credentials.size}`;
      credentials.set(credential, userId);
      return { session: { id: credential }, credential };
    },
    async revokeDeviceSession(id) {
      credentials.delete(id);
    },
  };
  const auth = createConnectorAuth({ state: { identity: {} }, identity });
  const principals = [];
  const runtime = {
    snapshot: async (_id, _client, principal) => {
      principals.push(principal);
      return { projects: [], boards: [], tickets: [] };
    },
    command: async () => ({}),
  };
  const app = createConnectorApp({
    runtime,
    identitySessions: {
      authenticate: async (credential) => {
        if (!credentials.has(credential)) throw new Error('no');
        return { principal: { kind: 'user', userId: credentials.get(credential) } };
      },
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
  const mcp = (headers = {}) =>
    fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_projects', arguments: {} },
      }),
    });

  const denied = await mcp();
  assert.equal(denied.status, 401);
  assert.match(
    denied.headers.get('www-authenticate'),
    /resource_metadata="https:\/\/convoy\.example\.ts\.net\/\.well-known\/oauth-protected-resource\/mcp"/,
  );
  assert.equal(
    (await fetch(`${base}/api/runtime`, { headers: { Host: '127.0.0.1:4317' } })).status,
    404,
  );
  const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.deepEqual(resource.authorization_servers, [origin]);
  const server = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(server.token_endpoint, `${origin}/oauth/token`);

  const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const registered = await fetch(`${base}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [redirect] }),
  });
  assert.equal(registered.status, 201);
  const { client_id } = await registered.json();
  const verifier = 'x'.repeat(64);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'abc',
  });
  const signIn = await fetch(`${base}/oauth/authorize?${params}`);
  assert.equal(signIn.status, 200);
  assert.match(await signIn.text(), /Connect ChatGPT to Convoy/);
  const bad = await fetch(`${base}/oauth/authorize?${params}`.replace('chatgpt.com', 'evil.com'));
  assert.equal(bad.status, 400);

  const form = (extra) =>
    fetch(`${base}/oauth/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
      body: new URLSearchParams({ ...Object.fromEntries(params), ...extra }),
    });
  const wrong = await form({ decision: 'allow', connection_code: 'AAAA-AAAA' });
  assert.equal(wrong.status, 400);
  assert.match(await wrong.text(), /wrong or has expired/);
  const allowed = await form({
    decision: 'allow',
    connection_code: auth.createConnectionCode('local').code,
  });
  assert.equal(allowed.status, 302);
  const back = new URL(allowed.headers.get('location'));
  assert.equal(back.searchParams.get('iss'), origin);
  assert.equal(back.searchParams.get('state'), 'abc');

  const tokens = await (
    await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: back.searchParams.get('code'),
        client_id,
        redirect_uri: redirect,
        code_verifier: verifier,
      }),
    })
  ).json();
  const ok = await mcp({ Authorization: `Bearer ${tokens.access_token}` });
  assert.equal(ok.status, 200);
  assert.deepEqual(principals.at(-1), { kind: 'user', userId: 'local' });
  const cancelled = await form({ decision: 'deny' });
  assert.equal(
    new URL(cancelled.headers.get('location')).searchParams.get('error'),
    'access_denied',
  );
});
