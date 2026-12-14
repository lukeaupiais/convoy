import { createHash, randomBytes } from 'node:crypto';

export const pluginAuthCommands = ['startPluginSignIn', 'finishPluginSignIn', 'disconnectPluginSignIn', 'setPluginSignInClient'];

const base64url = (value) => Buffer.from(value).toString('base64url');
const placeholder = (value) => typeof value !== 'string' || !value.trim() || /^<.*>$/.test(value.trim()) || value.includes('${');
const PENDING_MS = 10 * 60 * 1000;
const REFRESH_EARLY_MS = 60 * 1000;

/**
 * Signs people in to plugins' remote MCP servers (OAuth 2.1 with PKCE, as MCP
 * specifies): each person connects their own account, and Convoy keeps their
 * tokens sealed and refreshes them. The server's own metadata says where to
 * sign in; the app identity (client) comes from the workspace, the plugin, dynamic
 * registration, or Convoy's shared sign-in relay, in that order. The relay serves
 * services, like Google, that let no app register itself: it holds one shared app,
 * so Connect works without the workspace creating one.
 */
export function createPluginAuth({ state, sealer, request = globalThis.fetch, now = Date.now, principalKey, authorizeMember, authorizeAdmin, audit, save, refreshTools, relay }) {
  state.pluginGrants ??= [];
  state.pluginSignInClients ??= [];
  const pending = new Map();
  const metadata = new Map();
  const relayOrigin = typeof relay === 'string' && relay ? relay.replace(/\/$/, '') : undefined;
  let relayProviders;

  async function getJson(url) {
    const response = await request(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) return undefined;
    return response.json().catch(() => undefined);
  }
  /** Where the server's sign-in lives: its protected-resource metadata, then its authorization server's. */
  async function discover(url) {
    if (metadata.has(url)) return metadata.get(url);
    const target = new URL(url);
    const path = target.pathname === '/' ? '' : target.pathname;
    let resource;
    for (const candidate of [`${target.origin}/.well-known/oauth-protected-resource${path}`, `${target.origin}/.well-known/oauth-protected-resource`]) {
      resource = await getJson(candidate).catch(() => undefined);
      if (resource?.authorization_servers?.length) break;
    }
    if (!resource?.authorization_servers?.length) return undefined;
    const issuer = new URL(resource.authorization_servers[0]);
    const issuerPath = issuer.pathname === '/' ? '' : issuer.pathname.replace(/\/$/, '');
    let server;
    for (const candidate of [`${issuer.origin}/.well-known/oauth-authorization-server${issuerPath}`, `${issuer.origin}${issuerPath}/.well-known/openid-configuration`]) {
      server = await getJson(candidate).catch(() => undefined);
      if (server?.authorization_endpoint && server?.token_endpoint) break;
    }
    if (!server?.authorization_endpoint || !server?.token_endpoint) throw new Error('This plugin’s server doesn’t say how to sign in.');
    const found = {
      resource: resource.resource ?? url,
      issuer: server.issuer ?? issuer.href,
      authorizationEndpoint: server.authorization_endpoint,
      tokenEndpoint: server.token_endpoint,
      registrationEndpoint: server.registration_endpoint,
    };
    metadata.set(url, found);
    return found;
  }

  /** The relay's endpoints for an issuer, when a relay is set and serves it. */
  async function relayFor(issuer) {
    if (!relayOrigin) return undefined;
    if (!relayProviders || relayProviders.expiresAt < now()) {
      const found = await getJson(`${relayOrigin}/providers`).catch(() => undefined);
      relayProviders = { list: Array.isArray(found?.providers) ? found.providers : [], expiresAt: now() + (found ? 60 * 60 * 1000 : 60 * 1000) };
    }
    const match = relayProviders.list.find((item) => item.issuer === issuer);
    return match && { clientId: 'convoy', authorizationEndpoint: match.authorization_endpoint, tokenEndpoint: match.token_endpoint, shared: true };
  }
  /** Whether Connect will use the shared relay for this server, from what is already known (no network). */
  function sharedFor(url) {
    const found = metadata.get(url);
    if (!relayOrigin || !found) return false;
    return Boolean(relayProviders?.list.some((item) => item.issuer === found.issuer));
  }

  function pluginFor(pluginId, organizationId) {
    const plugin = state.plugins.find((item) => item.id === pluginId && item.organizationId === organizationId);
    if (!plugin) throw new Error('Plugin not found.');
    return plugin;
  }
  function remote(plugin, server) {
    const value = plugin.remoteServers?.[server];
    if (!value) throw new Error('This plugin server doesn’t need a sign-in.');
    return value;
  }
  const clientRecord = (plugin, server) =>
    state.pluginSignInClients.find((item) => item.organizationId === plugin.organizationId && item.plugin === plugin.name && item.server === server);

  /** The app identity to sign in with: the workspace's, the plugin's own, or one registered on the spot. */
  async function client(plugin, server, found, redirectUri) {
    const saved = clientRecord(plugin, server);
    if (saved) return { clientId: saved.clientId, ...(saved.secret ? { clientSecret: sealer.unseal(saved.secret, `plugin-client:${saved.id}`) } : {}) };
    const own = remote(plugin, server).oauth ?? {};
    if (!placeholder(own.clientId)) return { clientId: own.clientId, ...(!placeholder(own.clientSecret) ? { clientSecret: own.clientSecret } : {}) };
    if (!found.registrationEndpoint) {
      const shared = await relayFor(found.issuer);
      if (shared) return shared;
      throw Object.assign(new Error('This plugin needs a sign-in app first. A workspace admin adds its client ID in Settings > Plugins.'), { code: 'PLUGIN_CLIENT_NEEDED' });
    }
    const response = await request(found.registrationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ client_name: 'Convoy', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
      signal: AbortSignal.timeout(10000),
    });
    const registered = response.ok ? await response.json().catch(() => undefined) : undefined;
    if (!registered?.client_id) throw new Error('This plugin’s server refused to register Convoy for sign-in.');
    const record = { id: base64url(randomBytes(12)), organizationId: plugin.organizationId, plugin: plugin.name, server, clientId: registered.client_id, registered: true };
    if (registered.client_secret) record.secret = sealer.seal(registered.client_secret, `plugin-client:${record.id}`);
    state.pluginSignInClients.push(record);
    await save();
    return { clientId: record.clientId, ...(registered.client_secret ? { clientSecret: registered.client_secret } : {}) };
  }

  async function tokenRequest(found, app, body) {
    const response = await request(app.tokenEndpoint ?? found.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(Object.entries(body).filter(([, value]) => value !== undefined)).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok || typeof value.access_token !== 'string') throw new Error(value.error_description ?? value.error ?? `Sign-in failed (${response.status}).`);
    return value;
  }
  function grantFor(pluginId, server, who) {
    return state.pluginGrants.find((item) => item.pluginId === pluginId && item.server === server && item.principal === who);
  }
  function store(grant, value, previousRefresh) {
    grant.sealed = sealer.seal(JSON.stringify({ access: value.access_token, refresh: value.refresh_token ?? previousRefresh }), `plugin-grant:${grant.id}`);
    grant.expiresAt = Number.isFinite(value.expires_in) ? now() + value.expires_in * 1000 : undefined;
    grant.scope = typeof value.scope === 'string' ? value.scope : grant.scope;
  }

  async function start(command, actor) {
    const { organizationId } = await authorizeMember(command, actor);
    const plugin = pluginFor(command.pluginId, organizationId);
    const server = remote(plugin, command.server);
    if (typeof command.origin !== 'string' || !/^https?:\/\/[^/]+$/.test(command.origin)) throw new Error('Open Convoy in a browser to sign in.');
    const redirectUri = `${command.origin}/`;
    const found = await discover(server.url);
    if (!found) throw new Error('This plugin’s server doesn’t offer a sign-in.');
    const app = await client(plugin, command.server, found, redirectUri);
    const verifier = base64url(randomBytes(32));
    const id = `cps_${base64url(randomBytes(24))}`;
    for (const [key, value] of pending) if (value.expiresAt < now()) pending.delete(key);
    pending.set(id, { pluginId: plugin.id, organizationId, server: command.server, principal: principalKey(actor), verifier, redirectUri, expiresAt: now() + PENDING_MS });
    const url = new URL(app.authorizationEndpoint ?? found.authorizationEndpoint);
    const params = {
      response_type: 'code',
      client_id: app.clientId,
      redirect_uri: redirectUri,
      state: id,
      code_challenge: base64url(createHash('sha256').update(verifier).digest()),
      code_challenge_method: 'S256',
      resource: found.resource,
      ...(server.scopes?.length ? { scope: server.scopes.join(' ') } : {}),
      // Google only returns a refresh token when asked for offline access.
      ...(new URL(found.issuer).hostname === 'accounts.google.com' ? { access_type: 'offline', prompt: 'consent' } : {}),
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return { url: url.href };
  }

  async function finish(command, actor) {
    const flow = pending.get(command.state);
    if (!flow || flow.expiresAt < now() || flow.principal !== principalKey(actor)) throw new Error('This sign-in expired. Start it again from Convoy.');
    pending.delete(command.state);
    if (typeof command.error === 'string') throw new Error(`Sign-in was cancelled: ${command.error}.`);
    const plugin = pluginFor(flow.pluginId, flow.organizationId);
    const server = remote(plugin, flow.server);
    const found = await discover(server.url);
    const app = await client(plugin, flow.server, found, flow.redirectUri);
    const value = await tokenRequest(found, app, {
      grant_type: 'authorization_code', code: command.code, redirect_uri: flow.redirectUri, code_verifier: flow.verifier,
      client_id: app.clientId, client_secret: app.clientSecret, resource: found.resource,
    });
    let grant = grantFor(plugin.id, flow.server, flow.principal);
    if (!grant) {
      grant = { id: base64url(randomBytes(12)), pluginId: plugin.id, server: flow.server, principal: flow.principal };
      state.pluginGrants.push(grant);
    }
    store(grant, value);
    grant.connectedAt = new Date(now()).toISOString();
    await save();
    await audit(command, actor, 'plugin.sign_in', plugin.id);
    // A server that hid its tools until someone signed in shows them now.
    if (plugin.mcpTools?.[flow.server]?.error) await refreshTools(plugin, flow.server, value.access_token).catch(() => {});
    return { pluginId: plugin.id, server: flow.server, connected: true };
  }

  /**
   * The access token for a person on a plugin server, refreshed when it is about to
   * expire. Undefined when the server needs no sign-in; an error when it needs one.
   */
  async function token(pluginId, server, actor) {
    const plugin = state.plugins.find((item) => item.id === pluginId);
    const config = plugin?.remoteServers?.[server];
    if (!config) return undefined;
    const grant = grantFor(pluginId, server, principalKey(actor));
    if (!grant) throw new Error(`Connect ${plugin.displayName ?? plugin.name} first: it needs you to sign in. Use Connect in the chat’s Connectors menu or in Settings > Plugins.`);
    const saved = JSON.parse(sealer.unseal(grant.sealed, `plugin-grant:${grant.id}`));
    if (!grant.expiresAt || grant.expiresAt - REFRESH_EARLY_MS > now()) return saved.access;
    if (!saved.refresh) throw new Error(`Your sign-in to ${plugin.displayName ?? plugin.name} expired. Connect it again.`);
    const found = await discover(config.url);
    const app = await client(plugin, server, found, '');
    const value = await tokenRequest(found, app, { grant_type: 'refresh_token', refresh_token: saved.refresh, client_id: app.clientId, client_secret: app.clientSecret, resource: found.resource })
      .catch(() => { throw new Error(`Your sign-in to ${plugin.displayName ?? plugin.name} expired. Connect it again.`); });
    store(grant, value, saved.refresh);
    await save();
    return value.access_token;
  }

  async function disconnect(command, actor) {
    const { organizationId } = await authorizeMember(command, actor);
    const plugin = pluginFor(command.pluginId, organizationId);
    const before = state.pluginGrants.length;
    state.pluginGrants = state.pluginGrants.filter((item) => !(item.pluginId === plugin.id && item.server === command.server && item.principal === principalKey(actor)));
    if (state.pluginGrants.length !== before) {
      await save();
      await audit(command, actor, 'plugin.sign_out', plugin.id);
    }
    return { pluginId: plugin.id, server: command.server, connected: false };
  }

  /** A workspace admin sets the app identity (client) people sign in with; empty clientId removes it. */
  async function setClient(command, actor) {
    const { organizationId } = await authorizeAdmin(command, actor);
    const plugin = pluginFor(command.pluginId, organizationId);
    remote(plugin, command.server);
    state.pluginSignInClients = state.pluginSignInClients.filter((item) => !(item.organizationId === organizationId && item.plugin === plugin.name && item.server === command.server));
    const clientId = typeof command.clientId === 'string' ? command.clientId.trim() : '';
    if (clientId) {
      if (clientId.length > 500) throw new Error('Client ID is too long.');
      const record = { id: base64url(randomBytes(12)), organizationId, plugin: plugin.name, server: command.server, clientId };
      const secret = typeof command.clientSecret === 'string' ? command.clientSecret.trim() : '';
      if (secret) record.secret = sealer.seal(secret.slice(0, 2000), `plugin-client:${record.id}`);
      state.pluginSignInClients.push(record);
    }
    await save();
    await audit(command, actor, 'plugin.sign_in_client', plugin.id);
    return { pluginId: plugin.id, server: command.server, clientConfigured: Boolean(clientId) };
  }

  /** What the person sees for each remote server: whether they are connected and whether the workspace set an app. */
  function status(plugin, actor) {
    return Object.fromEntries(Object.keys(plugin.remoteServers ?? {}).map((server) => {
      const grant = grantFor(plugin.id, server, principalKey(actor));
      const saved = clientRecord(plugin, server);
      const url = plugin.remoteServers[server].url;
      // Learn in the background whether the relay serves this server, so the next snapshot can say so.
      if (relayOrigin && (!metadata.has(url) || !relayProviders)) void discover(url).then((found) => found && relayFor(found.issuer)).catch(() => {});
      return [server, {
        connected: Boolean(grant), ...(grant?.connectedAt ? { connectedAt: grant.connectedAt } : {}),
        clientConfigured: Boolean(saved && !saved.registered), sharedSignIn: sharedFor(url),
      }];
    }));
  }

  function command(command, actor) {
    if (command.action === 'startPluginSignIn') return start(command, actor);
    if (command.action === 'finishPluginSignIn') return finish(command, actor);
    if (command.action === 'disconnectPluginSignIn') return disconnect(command, actor);
    if (command.action === 'setPluginSignInClient') return setClient(command, actor);
    throw new Error('Unknown plugin sign-in command.');
  }
  /** Drops everything kept for a removed plugin. */
  function forget(plugin) {
    state.pluginGrants = state.pluginGrants.filter((item) => item.pluginId !== plugin.id);
  }
  return { command, token, status, forget, discover };
}
