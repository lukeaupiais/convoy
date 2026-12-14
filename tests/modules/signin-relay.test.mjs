import assert from 'node:assert/strict';
import test from 'node:test';
import { createRelay } from '../../apps/signin-relay/src/relay.mjs';

const origin = 'https://relay.example';
function relay(extra = {}) {
  const calls = [];
  const handle = createRelay({
    origin,
    stateKey: 'k'.repeat(40),
    clients: { google: { clientId: 'shared-id', clientSecret: 'shared-secret' } },
    request: async (url, init) => {
      calls.push({ url, body: new URLSearchParams(init.body) });
      return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }), { status: 200 });
    },
    ...extra,
  });
  return { handle, calls };
}
const authorizeUrl = (redirect) =>
  `${origin}/google/authorize?response_type=code&client_id=convoy&redirect_uri=${encodeURIComponent(redirect)}&state=cps_abc&code_challenge=ch&code_challenge_method=S256&scope=gmail.readonly`;

test('lists the sign-ins it serves', async () => {
  const { handle } = relay();
  const body = await (await handle(new Request(`${origin}/providers`))).json();
  assert.deepEqual(body.providers, [{ issuer: 'https://accounts.google.com', authorization_endpoint: `${origin}/google/authorize`, token_endpoint: `${origin}/google/token` }]);
});

test('sends a loopback install through Google and back with the code, keeping its PKCE challenge', async () => {
  const { handle } = relay();
  const start = await handle(new Request(authorizeUrl('http://127.0.0.1:5173/')));
  assert.equal(start.status, 302);
  const google = new URL(start.headers.get('location'));
  assert.equal(google.origin, 'https://accounts.google.com');
  assert.equal(google.searchParams.get('client_id'), 'shared-id');
  assert.equal(google.searchParams.get('redirect_uri'), `${origin}/google/callback`);
  assert.equal(google.searchParams.get('code_challenge'), 'ch');
  assert.equal(google.searchParams.get('access_type'), 'offline');
  const back = await handle(new Request(`${origin}/google/callback?code=c1&state=${encodeURIComponent(google.searchParams.get('state'))}`));
  assert.equal(back.status, 302);
  assert.equal(back.headers.get('location'), 'http://127.0.0.1:5173/?state=cps_abc&code=c1');
});

test('asks the person to confirm before handing a code to a remote install', async () => {
  const { handle } = relay();
  const google = new URL((await handle(new Request(authorizeUrl('https://convoy.example/')))).headers.get('location'));
  const page = await handle(new Request(`${origin}/google/callback?code=c1&state=${encodeURIComponent(google.searchParams.get('state'))}`));
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /https:\/\/convoy\.example/);
  assert.match(html, /href="https:\/\/convoy\.example\/\?state=cps_abc&#38;code=c1"/);
});

test('refuses bad return addresses, missing PKCE and tampered or expired state', async () => {
  let clock = 1000;
  const { handle } = relay({ allowedOrigins: ['https://convoy.example'], now: () => clock });
  for (const bad of ['http://evil.example/', 'https://evil.example/', 'https://convoy.example/x'])
    assert.equal((await handle(new Request(authorizeUrl(bad)))).status, 400, bad);
  assert.equal((await handle(new Request(authorizeUrl('http://127.0.0.1:5173/').replace('&code_challenge_method=S256', '')))).status, 400);
  const state = new URL((await handle(new Request(authorizeUrl('http://127.0.0.1:5173/')))).headers.get('location')).searchParams.get('state');
  const [body, mac] = state.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), r: 'https://evil.example/' })).toString('base64url');
  assert.equal((await handle(new Request(`${origin}/google/callback?code=c&state=${forged}.${mac}`))).status, 400);
  clock += 11 * 60 * 1000;
  assert.equal((await handle(new Request(`${origin}/google/callback?code=c&state=${encodeURIComponent(state)}`))).status, 400);
});

test('adds the shared secret when trading a code or refresh token, and passes tokens through', async () => {
  const { handle, calls } = relay();
  const post = (body) => handle(new Request(`${origin}/google/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) }));
  const first = await post({ grant_type: 'authorization_code', code: 'c1', code_verifier: 'v', redirect_uri: 'http://127.0.0.1:5173/', client_id: 'convoy' });
  assert.deepEqual(await first.json(), { access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(calls[0].body.get('client_secret'), 'shared-secret');
  assert.equal(calls[0].body.get('client_id'), 'shared-id');
  assert.equal(calls[0].body.get('redirect_uri'), `${origin}/google/callback`);
  assert.equal(calls[0].body.get('code_verifier'), 'v');
  await post({ grant_type: 'refresh_token', refresh_token: 'rt' });
  assert.equal(calls[1].body.get('refresh_token'), 'rt');
  assert.equal((await post({ grant_type: 'authorization_code', code: 'c1' })).status, 400);
  assert.equal((await post({ grant_type: 'client_credentials' })).status, 400);
});
