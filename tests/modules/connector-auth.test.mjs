import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createConnectorAuth } from '../../apps/daemon/src/modules/identity/index.mjs';

function setup({ fetchClientMetadata } = {}) {
  const state = { identity: {} };
  const sessions = [];
  const identity = {
    async openDeviceSession({ userId, deviceId, scope }) {
      const session = { id: `dvs_${sessions.length}`, userId, deviceId, scope, state: 'active' };
      sessions.push(session);
      return { session, credential: `dvc_${session.id}` };
    },
    async revokeDeviceSession(id) {
      sessions.find((session) => session.id === id).state = 'revoked';
    },
  };
  let clock = 1_000_000;
  const auth = createConnectorAuth({
    state,
    identity,
    fetchClientMetadata,
    now: () => clock,
  });
  return { auth, sessions, state, advance: (ms) => (clock += ms) };
}

const verifier = 'v'.repeat(50);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const redirect = 'https://claude.ai/api/mcp/auth_callback';

async function authorize(auth, clientId, code, access) {
  const request = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 's1',
  };
  return auth.approve(request, { connectionCode: code }, access);
}

test('an AI app connects with a one-time connection code, PKCE and a device session', async () => {
  const { auth, sessions } = setup();
  const client = await auth.registerClient({ client_name: 'Claude', redirect_uris: [redirect] });
  assert.equal(client.token_endpoint_auth_method, 'none');
  const { code } = auth.createConnectionCode('local');
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const back = await authorize(auth, client.client_id, code.toLowerCase().replace('-', ' '));
  assert.equal(back.origin + back.pathname, redirect);
  assert.equal(back.searchParams.get('state'), 's1');
  await assert.rejects(() => authorize(auth, client.client_id, code), /wrong or has expired/);

  const exchange = {
    grant_type: 'authorization_code',
    code: back.searchParams.get('code'),
    client_id: client.client_id,
    redirect_uri: redirect,
  };
  await assert.rejects(() => auth.token({ ...exchange, code_verifier: 'w'.repeat(50) }), /invalid/);
  const again = await authorize(auth, client.client_id, auth.createConnectionCode('local').code);
  const tokens = await auth.token({
    ...exchange,
    code: again.searchParams.get('code'),
    code_verifier: verifier,
  });
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(sessions.at(-1).deviceId, `connector:${client.client_id}`);
  assert.equal(sessions.at(-1).userId, 'local');
  assert.equal(sessions.at(-1).scope, 'mcp:write');

  const refreshed = await auth.token({
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token,
    client_id: client.client_id,
  });
  assert.notEqual(refreshed.access_token, tokens.access_token);
  assert.equal(sessions.at(-2).state, 'revoked');
  await assert.rejects(
    () => auth.token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }),
    /invalid/,
  );

  const [app] = auth.connectedApps('local');
  assert.equal(app.name, 'Claude');
  assert.deepEqual(auth.connectedApps('someone-else'), []);
  await assert.rejects(() => auth.disconnect('someone-else', app.id), /not found/);
  await auth.disconnect('local', app.id);
  assert.equal(sessions.at(-1).state, 'revoked');
  assert.deepEqual(auth.connectedApps('local'), []);
});

test('a person can connect an AI app that only reads', async () => {
  const { auth, sessions } = setup();
  const client = await auth.registerClient({ client_name: 'ChatGPT', redirect_uris: [redirect] });
  const code = auth.createConnectionCode('local').code;
  await assert.rejects(() => authorize(auth, client.client_id, code, 'admin'), /read or write/);
  const back = await authorize(auth, client.client_id, code, 'read');
  const tokens = await auth.token({
    grant_type: 'authorization_code',
    code: back.searchParams.get('code'),
    client_id: client.client_id,
    redirect_uri: redirect,
    code_verifier: verifier,
  });
  assert.equal(sessions.at(-1).scope, 'mcp:read');
  await auth.token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  assert.equal(sessions.at(-1).scope, 'mcp:read');
  assert.equal(auth.connectedApps('local')[0].access, 'read');
});

test('connection requests are checked before anything is shown or issued', async () => {
  const { auth, advance } = setup();
  await assert.rejects(
    () => auth.registerClient({ redirect_uris: ['http://evil.example.com/cb'] }),
    /HTTPS/,
  );
  const client = await auth.registerClient({ redirect_uris: [redirect] });
  const base = {
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  };
  assert.deepEqual(await auth.checkAuthorization(base), {
    clientName: 'AI app',
    returnHost: 'claude.ai',
  });
  await assert.rejects(
    () => auth.checkAuthorization({ ...base, redirect_uri: 'https://evil.example.com/cb' }),
    /not registered/,
  );
  await assert.rejects(
    () => auth.checkAuthorization({ ...base, code_challenge_method: 'plain' }),
    /PKCE/,
  );
  await assert.rejects(
    () => auth.checkAuthorization({ ...base, client_id: 'nope' }),
    /Unknown client/,
  );
  const guessed = auth.createConnectionCode('local').code;
  for (let attempt = 0; attempt < 10; attempt += 1)
    await assert.rejects(() => authorize(auth, client.client_id, `ZZZZ-ZZZ${attempt}`));
  await assert.rejects(() => authorize(auth, client.client_id, guessed), /wrong or has expired/);
  const { code } = auth.createConnectionCode('local');
  advance(11 * 60 * 1000);
  await assert.rejects(() => authorize(auth, client.client_id, code), /expired/);
});

test('an AI app can name itself by the URL of its client metadata document', async () => {
  const clientId = 'https://claude.ai/oauth/mcp-client-metadata';
  let fetched = 0;
  let document = { client_id: clientId, client_name: 'Claude', redirect_uris: [redirect] };
  const { auth, sessions, advance } = setup({
    fetchClientMetadata: async (url) => {
      fetched += 1;
      assert.equal(url, clientId);
      return document;
    },
  });
  const back = await authorize(auth, clientId, auth.createConnectionCode('local').code);
  await auth.token({
    grant_type: 'authorization_code',
    code: back.searchParams.get('code'),
    client_id: clientId,
    redirect_uri: redirect,
    code_verifier: verifier,
  });
  assert.equal(sessions.at(-1).deviceId, `connector:${clientId}`);
  assert.equal(auth.connectedApps('local')[0].name, 'Claude');
  await authorize(auth, clientId, auth.createConnectionCode('local').code);
  assert.equal(fetched, 1, 'the document is cached for a few minutes');

  advance(6 * 60 * 1000);
  document = { ...document, client_id: 'https://evil.example.com/metadata' };
  await assert.rejects(
    () => authorize(auth, clientId, auth.createConnectionCode('local').code),
    /different client_id/,
  );
  document = { ...document, client_id: clientId, token_endpoint_auth_method: 'private_key_jwt' };
  await assert.rejects(
    () => authorize(auth, clientId, auth.createConnectionCode('local').code),
    /public clients/,
  );
  await assert.rejects(
    () => authorize(auth, 'https://claude.ai/', auth.createConnectionCode('local').code),
    /not a valid metadata/,
  );
  const offline = setup({
    fetchClientMetadata: async () => {
      throw new Error('timed out');
    },
  });
  await assert.rejects(
    () => authorize(offline.auth, clientId, offline.auth.createConnectionCode('local').code),
    /Could not read the client metadata: timed out/,
  );
});
