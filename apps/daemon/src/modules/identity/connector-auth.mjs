import { createHash, randomBytes, randomUUID } from 'node:crypto';

const CONNECTION_CODE_TTL_MS = 10 * 60 * 1000;
const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CLIENTS = 200;
const MAX_WRONG_CODES = 10;
const METADATA_TTL_MS = 5 * 60 * 1000;
const ACCESS_LEVELS = new Set(['read', 'write']);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * OAuth 2.1 for AI apps that connect to Convoy's MCP server (Claude, ChatGPT): dynamic client
 * registration, an authorization code with PKCE, and rotating refresh tokens. A person approves
 * an app with a short connection code made in Convoy, so the sign-in page works without a
 * Convoy browser session. Each grant's access token is a device session for that person scoped
 * to the MCP endpoint (`mcp:read` or `mcp:write`), so it cannot call the rest of the API, and
 * revoking it ends access at once.
 */
export function createConnectorAuth({
  state,
  identity,
  fetchClientMetadata,
  save = async () => {},
  now = () => Date.now(),
}) {
  const records = state.identity;
  records.connectorClients ??= [];
  records.connectorGrants ??= [];
  const connectionCodes = new Map();
  let wrongCodes = 0;
  const authorizationCodes = new Map();

  function sweep(map) {
    for (const [key, value] of map) if (value.expiresAt <= now()) map.delete(key);
  }

  function client(clientId) {
    const found = records.connectorClients.find((candidate) => candidate.id === clientId);
    if (!found) throw oauthError('invalid_client', 'Unknown client.');
    return found;
  }

  /**
   * A registered client, or one whose client_id is the HTTPS URL of its own metadata document
   * (Client ID Metadata Documents). The document is read again at most every few minutes, so a
   * client that changes its redirect URIs is seen soon.
   */
  async function resolveClient(clientId) {
    if (!String(clientId ?? '').startsWith('https://')) return client(clientId);
    const cached = records.connectorClients.find((candidate) => candidate.id === clientId);
    if (cached && Date.parse(cached.fetchedAt) > now() - METADATA_TTL_MS) return cached;
    const url = metadataUrl(clientId);
    if (!fetchClientMetadata) throw oauthError('invalid_client', 'Unknown client.');
    let document;
    try {
      document = await fetchClientMetadata(url);
    } catch (error) {
      throw oauthError('invalid_client', `Could not read the client metadata: ${error.message}`);
    }
    if (document?.client_id !== clientId)
      throw oauthError('invalid_client', 'The client metadata names a different client_id.');
    if (![undefined, 'none'].includes(document.token_endpoint_auth_method))
      throw oauthError('invalid_client', 'Only public clients (no client secret) are supported.');
    const fields = clientFields(document);
    const record = cached ?? { id: clientId, createdAt: new Date(now()).toISOString() };
    Object.assign(record, fields, { fetchedAt: new Date(now()).toISOString() });
    if (!cached) records.connectorClients.push(record);
    trimClients();
    await save();
    return record;
  }

  function trimClients() {
    // Unused registrations are cheap to make, so the oldest without a grant give way first.
    while (records.connectorClients.length > MAX_CLIENTS) {
      const unused = records.connectorClients.findIndex(
        (candidate) => !records.connectorGrants.some((grant) => grant.clientId === candidate.id),
      );
      records.connectorClients.splice(unused === -1 ? 0 : unused, 1);
    }
  }

  async function registerClient(input = {}) {
    const registered = {
      id: `cnc_${randomUUID()}`,
      ...clientFields(input),
      createdAt: new Date(now()).toISOString(),
    };
    records.connectorClients.push(registered);
    trimClients();
    await save();
    return {
      client_id: registered.id,
      client_name: registered.name,
      redirect_uris: registered.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      client_id_issued_at: Math.floor(now() / 1000),
    };
  }

  /** A one-time code, shown in Convoy, that lets one AI app act as this person. */
  function createConnectionCode(userId) {
    sweep(connectionCodes);
    const bytes = randomBytes(8);
    const raw = [...bytes].map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    const expiresAt = now() + CONNECTION_CODE_TTL_MS;
    connectionCodes.set(digest(normalizeCode(code)), { userId, expiresAt });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** Checks an authorization request before the sign-in page is shown. */
  async function checkAuthorization(input) {
    const registered = await resolveClient(input.client_id);
    if (input.response_type !== 'code')
      throw oauthError('unsupported_response_type', 'Only response_type=code is supported.');
    if (!registered.redirectUris.includes(input.redirect_uri))
      throw oauthError('invalid_request', 'redirect_uri is not registered for this client.');
    if (
      input.code_challenge_method !== 'S256' ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(input.code_challenge ?? '')
    )
      throw oauthError('invalid_request', 'A PKCE S256 code_challenge is required.');
    return { clientName: registered.name, returnHost: new URL(input.redirect_uri).host };
  }

  /**
   * Approves the request and returns the redirect back to the app. The approver is a person
   * signed in to Convoy in this browser (`userId`, checked by the caller) or a connection code.
   * `access` is `read` (read-only tools) or `write` (every tool).
   */
  async function approve(input, { connectionCode, userId }, access = 'write') {
    await checkAuthorization(input);
    if (!ACCESS_LEVELS.has(access))
      throw oauthError('invalid_request', 'Choose read or write access.');
    const approver = userId ?? redeemConnectionCode(connectionCode);
    sweep(authorizationCodes);
    const code = randomBytes(32).toString('base64url');
    authorizationCodes.set(digest(code), {
      clientId: input.client_id,
      redirectUri: input.redirect_uri,
      challenge: input.code_challenge,
      userId: approver,
      access,
      expiresAt: now() + AUTHORIZATION_CODE_TTL_MS,
    });
    const target = new URL(input.redirect_uri);
    target.searchParams.set('code', code);
    if (input.state) target.searchParams.set('state', input.state);
    return target;
  }

  /** The person a connection code was made for; the code works once. */
  function redeemConnectionCode(connectionCode) {
    sweep(connectionCodes);
    const key = digest(normalizeCode(connectionCode));
    const pending = connectionCodes.get(key);
    if (!pending) {
      // Guessing is cut short: after a few wrong codes every open code stops working.
      if (++wrongCodes >= MAX_WRONG_CODES) {
        connectionCodes.clear();
        wrongCodes = 0;
      }
      throw oauthError('access_denied', 'That connection code is wrong or has expired.');
    }
    connectionCodes.delete(key);
    wrongCodes = 0;
    return pending.userId;
  }

  async function issue(grant) {
    const opened = await identity.openDeviceSession({
      userId: grant.userId,
      deviceId: `connector:${grant.clientId}`,
      ttlMs: ACCESS_TTL_MS,
      scope: `mcp:${grant.access}`,
    });
    const refreshToken = `cnr_${randomBytes(32).toString('base64url')}`;
    grant.sessionId = opened.session.id;
    grant.refreshHash = digest(refreshToken);
    grant.refreshedAt = new Date(now()).toISOString();
    await save();
    return {
      access_token: opened.credential,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope: 'convoy',
    };
  }

  async function token(input = {}) {
    if (input.grant_type === 'authorization_code') {
      sweep(authorizationCodes);
      const key = digest(String(input.code ?? ''));
      const pending = authorizationCodes.get(key);
      authorizationCodes.delete(key);
      if (
        !pending ||
        pending.clientId !== input.client_id ||
        pending.redirectUri !== input.redirect_uri ||
        pkce(String(input.code_verifier ?? '')) !== pending.challenge
      )
        throw oauthError('invalid_grant', 'The authorization code is invalid.');
      client(pending.clientId);
      const grant = {
        id: `cng_${randomUUID()}`,
        clientId: pending.clientId,
        userId: pending.userId,
        access: pending.access,
        createdAt: new Date(now()).toISOString(),
      };
      records.connectorGrants.push(grant);
      return issue(grant);
    }
    if (input.grant_type === 'refresh_token') {
      const grant = records.connectorGrants.find(
        (candidate) => candidate.refreshHash === digest(String(input.refresh_token ?? '')),
      );
      if (!grant || (input.client_id && grant.clientId !== input.client_id))
        throw oauthError('invalid_grant', 'The refresh token is invalid.');
      await revokeSession(grant.sessionId);
      return issue(grant);
    }
    throw oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  async function revokeSession(sessionId) {
    try {
      await identity.revokeDeviceSession(sessionId);
    } catch {
      /* A session already gone needs no revoking. */
    }
  }

  /** The AI apps this person has connected. */
  function connectedApps(userId) {
    return records.connectorGrants
      .filter((grant) => grant.userId === userId)
      .map((grant) => ({
        id: grant.id,
        name:
          records.connectorClients.find((candidate) => candidate.id === grant.clientId)?.name ??
          'AI app',
        access: grant.access,
        connectedAt: grant.createdAt,
        refreshedAt: grant.refreshedAt,
      }));
  }

  /** The person who connected this app, for an admin revoking it. */
  function grantOwner(grantId) {
    return records.connectorGrants.find((grant) => grant.id === grantId)?.userId;
  }

  async function disconnect(userId, grantId) {
    const index = records.connectorGrants.findIndex(
      (grant) => grant.id === grantId && grant.userId === userId,
    );
    if (index === -1) throw new Error('Connected app not found.');
    const [grant] = records.connectorGrants.splice(index, 1);
    await revokeSession(grant.sessionId);
    await save();
  }

  return Object.freeze({
    registerClient,
    createConnectionCode,
    checkAuthorization,
    approve,
    token,
    connectedApps,
    grantOwner,
    disconnect,
  });
}

export function oauthError(code, description) {
  return Object.assign(new Error(description), { oauth: code });
}

function clientFields(input) {
  const redirectUris = input.redirect_uris;
  if (!Array.isArray(redirectUris) || !redirectUris.length || redirectUris.length > 10)
    throw oauthError('invalid_redirect_uri', 'Give one to ten redirect_uris.');
  for (const uri of redirectUris) validRedirect(uri);
  const name =
    String(input.client_name ?? 'AI app')
      .trim()
      .slice(0, 100) || 'AI app';
  return { name, redirectUris: [...redirectUris] };
}

/** A client_id that is a metadata document URL: HTTPS with a path, nothing else. */
function metadataUrl(clientId) {
  let url;
  try {
    url = new URL(clientId);
  } catch {
    throw oauthError('invalid_client', 'Unknown client.');
  }
  if (url.username || url.password || url.hash || url.pathname === '/' || clientId.length > 500)
    throw oauthError('invalid_client', 'The client_id is not a valid metadata document URL.');
  return url.toString();
}

function validRedirect(uri) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw oauthError('invalid_redirect_uri', `Not a URL: ${uri}`);
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (parsed.hash || !(parsed.protocol === 'https:' || (parsed.protocol === 'http:' && loopback)))
    throw oauthError('invalid_redirect_uri', 'Redirect URIs must be HTTPS, or HTTP on loopback.');
}

function normalizeCode(code) {
  return String(code ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function pkce(verifier) {
  return createHash('sha256').update(verifier).digest('base64url');
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}
