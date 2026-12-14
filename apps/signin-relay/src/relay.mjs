import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Convoy's shared sign-in relay. Some services (Google) let no app register itself
 * for sign-in, so each Convoy install would need its own OAuth app. The relay holds
 * one shared app instead: every install signs people in through it with one click.
 *
 * It keeps nothing. The install's PKCE challenge goes to the provider untouched, so a
 * code is useless without the verifier only the install has; the relay adds the
 * shared app's secret when the install trades that code, or a refresh token, for
 * tokens. Tokens pass through and are never stored.
 */
const STATE_MS = 10 * 60 * 1000;

const PROVIDERS = {
  google: {
    issuer: 'https://accounts.google.com',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    // Google only returns a refresh token when asked for offline access.
    extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
  },
};

const json = (status, value) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const oauthError = (status, error, description) => json(status, { error, error_description: description });
const loopback = (url) => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
const escape = (value) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Where an install may get its code back: its own address with path "/", the shape Convoy uses. */
function returnAddress(value, allowed) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return undefined;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url))) return undefined;
  if (allowed.length && !loopback(url) && !allowed.includes(url.origin)) return undefined;
  return url;
}

/**
 * @param {{ origin: string, stateKey: string, clients: Record<string, {clientId: string, clientSecret: string}>,
 *   allowedOrigins?: string[], request?: typeof fetch, now?: () => number }} config
 */
export function createRelay({ origin, stateKey, clients, allowedOrigins = [], request = globalThis.fetch, now = Date.now }) {
  if (!stateKey || stateKey.length < 32) throw new Error('The relay needs a state key of at least 32 characters.');
  const sign = (body) => createHmac('sha256', stateKey).update(body).digest('base64url');
  const pack = (value) => {
    const body = Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${body}.${sign(body)}`;
  };
  function unpack(value) {
    const [body, mac] = String(value ?? '').split('.');
    if (!body || !mac) return undefined;
    const expected = Buffer.from(sign(body));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString());
      return parsed.exp > now() ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  const provider = (name) => (PROVIDERS[name] && clients[name]?.clientId ? { ...PROVIDERS[name], ...clients[name] } : undefined);
  const callback = (name) => `${origin}/${name}/callback`;

  /** What installs read to learn which sign-ins the relay serves. */
  function providers() {
    return json(200, {
      providers: Object.keys(PROVIDERS)
        .filter(provider)
        .map((name) => ({ issuer: PROVIDERS[name].issuer, authorization_endpoint: `${origin}/${name}/authorize`, token_endpoint: `${origin}/${name}/token` })),
    });
  }

  function authorize(name, url) {
    const app = provider(name);
    const params = url.searchParams;
    const back = returnAddress(params.get('redirect_uri'), allowedOrigins);
    if (!app || !back) return new Response('This sign-in link is not valid.', { status: 400 });
    if (params.get('code_challenge_method') !== 'S256' || !params.get('code_challenge') || !params.get('state'))
      return new Response('This sign-in link is missing its PKCE challenge.', { status: 400 });
    const target = new URL(app.authorize);
    const forward = {
      response_type: 'code',
      client_id: app.clientId,
      redirect_uri: callback(name),
      scope: params.get('scope') ?? '',
      code_challenge: params.get('code_challenge'),
      code_challenge_method: 'S256',
      state: pack({ r: back.href, s: params.get('state'), n: randomBytes(8).toString('base64url'), exp: now() + STATE_MS }),
      ...app.extra,
    };
    for (const [key, value] of Object.entries(forward)) if (value) target.searchParams.set(key, value);
    return Response.redirect(target.href, 302);
  }

  function finish(url) {
    const flow = unpack(url.searchParams.get('state'));
    if (!flow) return new Response('This sign-in expired. Start it again from Convoy.', { status: 400 });
    const back = new URL(flow.r);
    back.searchParams.set('state', flow.s);
    if (url.searchParams.get('code')) back.searchParams.set('code', url.searchParams.get('code'));
    else back.searchParams.set('error', url.searchParams.get('error') ?? 'access_denied');
    // A loopback install is on the person's own machine. Anywhere else, the person
    // confirms the address, so a sign-in someone else started can't land elsewhere.
    if (loopback(back)) return Response.redirect(back.href, 302);
    const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Finish signing in</title>
<body style="font:16px system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem">
<h1 style="font-size:1.25rem">Finish signing in to Convoy</h1>
<p>Your account will be connected to the Convoy at <strong>${escape(back.origin)}</strong>.</p>
<p>Only continue if you started this sign-in there.</p>
<p><a href="${escape(back.href)}" style="display:inline-block;padding:.5rem 1rem;background:#1a1a1a;color:#fff;border-radius:6px;text-decoration:none">Continue</a></p></body>`;
    return new Response(page, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'referrer-policy': 'no-referrer' },
    });
  }

  async function token(name, incoming) {
    const app = provider(name);
    if (!app) return oauthError(404, 'invalid_request', 'This relay does not serve that sign-in.');
    const form = new URLSearchParams(await incoming.text());
    const grant = form.get('grant_type');
    const body = new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, grant_type: grant ?? '' });
    if (grant === 'authorization_code') {
      if (!form.get('code') || !form.get('code_verifier')) return oauthError(400, 'invalid_request', 'A code and its PKCE verifier are required.');
      body.set('code', form.get('code'));
      body.set('code_verifier', form.get('code_verifier'));
      body.set('redirect_uri', callback(name));
    } else if (grant === 'refresh_token') {
      if (!form.get('refresh_token')) return oauthError(400, 'invalid_request', 'A refresh token is required.');
      body.set('refresh_token', form.get('refresh_token'));
    } else return oauthError(400, 'unsupported_grant_type', 'Only authorization_code and refresh_token are supported.');
    const response = await request(app.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const value = await response.json().catch(() => ({ error: 'server_error' }));
    return json(response.status, value);
  }

  /** Handles one request (web-standard Request and Response, so it runs on Node or an edge runtime). */
  return async function handle(incoming) {
    const url = new URL(incoming.url);
    const [, name, step] = url.pathname.split('/');
    if (incoming.method === 'GET' && url.pathname === '/providers') return providers();
    if (incoming.method === 'GET' && url.pathname === '/health') return json(200, { ok: true });
    if (incoming.method === 'GET' && step === 'authorize') return authorize(name, url);
    if (incoming.method === 'GET' && step === 'callback' && PROVIDERS[name]) return finish(url);
    if (incoming.method === 'POST' && step === 'token') return token(name, incoming);
    return new Response('Not found.', { status: 404 });
  };
}
