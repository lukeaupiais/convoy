import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { sessionStream } from './session-stream.mjs';
import { parseLiveViews, runtimeLive } from './runtime-live.mjs';
import { createStaticAssets } from './static-assets.mjs';
import { serveMcp } from './mcp-endpoint.mjs';
import { serveConnectorOAuth } from './connector-oauth.mjs';
import {
  clearSessionCookie,
  resolveRequestIdentity,
  sessionResponse,
  stripCredentials,
} from './identity-session.mjs';

const localHost = /^127\.0\.0\.1:(4317|5173)$/;
const localOrigin = /^http:\/\/127\.0\.0\.1:(4317|5173)$/;

export function createApp({
  runtime,
  auth,
  identitySessions,
  runnerEnrollment,
  deployment,
  access = { host: localHost, origin: localOrigin },
  staticDirectory,
  previewFrames,
  connector,
}) {
  if (!runtime || !auth) throw new Error('HTTP transport requires runtime and auth ports.');
  if (!(access.host instanceof RegExp) || !(access.origin instanceof RegExp))
    throw new Error('HTTP access policy requires host and origin regular expressions.');
  if (access.requireAuthentication && !identitySessions?.authenticate)
    throw new Error('Remote HTTP access requires an identity session port.');
  // The person signed in to Convoy's web app in this browser, who can approve an AI app.
  const signedIn = async (req) => {
    try {
      const found = await resolveRequestIdentity(req, identitySessions, false);
      if (found.source !== 'cookie' || found.principal?.kind !== 'user' || found.session?.scope)
        return undefined;
      const userId = found.principal.userId;
      return { userId, name: identitySessions.userName?.(userId) };
    } catch {
      return undefined;
    }
  };
  const serveStatic = staticDirectory ? createStaticAssets(staticDirectory, { previewFrames }) : null;
  return createServer(async (req, res) => {
    const json = (status, data, headers = {}) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...headers,
      });
      res.end(JSON.stringify(data));
      return true;
    };
    if (
      !matches(access.host, req.headers.host ?? '') ||
      (req.headers.origin && !matches(access.origin, req.headers.origin))
    )
      return json(403, { error: 'Client origin is not allowed.' });
    const mcpRoute = /^\/mcp\/?(?:\?.*)?$/.test(req.url ?? '');
    // A deployment at a public HTTPS origin signs AI apps in on its own origin.
    if (connector && /^\/(?:oauth\/|\.well-known\/(?:oauth|openid))/.test(req.url ?? '')) {
      try {
        if (await serveConnectorOAuth(req, res, connector.auth, connector.origin, json, signedIn))
          return;
      } catch {
        if (!res.headersSent) json(500, { error: 'Local backend error.' });
        else res.end();
        return;
      }
    }
    const contentType = req.headers['content-type'] ?? '';
    // MCP clients may name a charset; every other POST must say exactly application/json.
    if (
      req.method === 'POST' &&
      contentType !== 'application/json' &&
      !(mcpRoute && /^application\/json\s*(?:;\s*charset=utf-8\s*)?$/i.test(contentType))
    )
      return json(415, { error: 'JSON required.' });
    try {
      if (serveStatic && (await serveStatic(req, res))) return;
      if (req.url === '/.well-known/convoy' && req.method === 'GET') {
        if (!deployment) return json(404, { error: 'Deployment discovery is not configured.' });
        return json(200, deployment, { 'Cache-Control': 'public, max-age=300' });
      }
      const publicIdentityRoute =
        req.method === 'POST' &&
        ['/auth/bootstrap', '/auth/session', '/runner-enrollments'].includes(req.url);
      let requestIdentity;
      try {
        requestIdentity = await resolveRequestIdentity(
          req,
          identitySessions,
          Boolean(access.requireAuthentication && !publicIdentityRoute),
        );
      } catch {
        return json(
          401,
          { error: 'Authentication required.' },
          { 'WWW-Authenticate': mcpRoute && connector ? connectorChallenge(connector.origin) : 'Bearer' },
        );
      }
      if (requestIdentity.source === 'cookie' && req.method === 'POST' && !req.headers.origin)
        return json(403, {
          error: 'A trusted origin is required for cookie-authenticated mutations.',
        });
      const mcpScope = requestIdentity.session?.scope;
      if (mcpRoute) return await serveMcp(req, res, runtime, requestIdentity.principal, json, mcpScope);
      // Tokens issued to AI apps are for the MCP endpoint only.
      if (mcpScope) return json(403, { error: 'This token works only on /mcp.' });
      const streamRoute = /^\/api\/runtime\/(\d{1,10}|chat-[a-f0-9-]{36})\/events$/.exec(
        req.url ?? '',
      );
      if (streamRoute && req.method === 'GET') {
        if (!(await sessionStream(req, res, runtime, streamRoute[1], requestIdentity.principal)))
          json(404, { error: 'Session not found.' });
        return;
      }
      const liveUrl = new URL(req.url ?? '/', 'http://local');
      if (liveUrl.pathname === '/api/runtime/live' && req.method === 'GET') {
        const views = parseLiveViews(liveUrl.searchParams.getAll('view'));
        if (!views) return json(400, { error: 'Invalid live view.' });
        const client = liveUrl.searchParams.get('client') ?? undefined;
        // Clients that apply per-record list changes ask for them; older ones get whole lists.
        const itemPatches = liveUrl.searchParams.get('patches') === 'items';
        if (!(await runtimeLive(req, res, runtime, { views, client, principal: requestIdentity.principal, itemPatches })))
          json(404, { error: 'Not found.' });
        return;
      }
      const workflowWebhookRoute = /^\/api\/workflow-events\/([A-Za-z0-9][\w.-]{0,99})$/.exec(req.url ?? '');
      if (workflowWebhookRoute && req.method === 'POST') {
        if (requestIdentity.source !== 'bearer' || requestIdentity.principal?.kind !== 'service-principal')
          return json(401, { error: 'A service-principal bearer credential is required.' }, { 'WWW-Authenticate': 'Bearer' });
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (Buffer.byteLength(body) > 256_000) return json(413, { error: 'Request too large.' });
        }
        let payload;
        try { payload = JSON.parse(body); }
        catch { return json(400, { error: 'Invalid JSON.' }); }
        try {
          return json(200, await runtime.receiveWorkflowWebhook(workflowWebhookRoute[1], payload, requestIdentity.principal));
        } catch (error) {
          return json(/credential|principal|not authorized|permission|unavailable/i.test(error.message) ? 403 : 400,
            { error: error.message });
        }
      }
      const contextRoute = /^\/api\/context\/(\d{1,10}|chat-[a-f0-9-]{36})\/([a-f0-9]{64})(?:\/(docx|pptx|xlsx))?$/.exec(
        req.url ?? '',
      );
      if (contextRoute && req.method === 'GET') {
        try {
          if (contextRoute[3]) {
            // An artifact made as Markdown or CSV, downloaded as the Office file it stands for.
            const file = await runtime.exportContext(
              contextRoute[1],
              contextRoute[2],
              contextRoute[3],
              requestIdentity.principal,
            );
            res.writeHead(200, {
              'Content-Type': file.mime,
              'Content-Length': file.bytes.length,
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
              'Content-Disposition': 'attachment',
            });
            res.end(file.bytes);
            return;
          }
          const { meta, bytes } = await runtime.readContext(
            contextRoute[1],
            contextRoute[2],
            requestIdentity.principal,
          );
          res.writeHead(200, {
            'Content-Type': meta.mime,
            'Content-Length': bytes.length,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
          });
          res.end(bytes);
        } catch (error) {
          json(404, { error: error.message });
        }
        return;
      }
      const browserRoute = /^\/api\/sessions\/(\d{1,10}|chat-[a-f0-9-]{36})\/browser\.jpg(?:\?n=\d{1,10})?$/.exec(
        req.url ?? '',
      );
      if (browserRoute && req.method === 'GET') {
        try {
          const bytes = await runtime.readBrowserFrame(browserRoute[1], requestIdentity.principal);
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': bytes.length,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(bytes);
        } catch (error) {
          json(404, { error: error.message });
        }
        return;
      }
      const ticketFileRoute = /^\/api\/tickets\/(\d{1,10})\/attachments\/([a-f0-9]{64})$/.exec(
        req.url ?? '',
      );
      if (ticketFileRoute && req.method === 'GET') {
        try {
          const { meta, bytes } = await runtime.readTicketFile(
            Number(ticketFileRoute[1]),
            ticketFileRoute[2],
            requestIdentity.principal,
          );
          res.writeHead(200, {
            'Content-Type': meta.mime,
            'Content-Length': bytes.length,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
          });
          res.end(bytes);
        } catch (error) {
          json(404, { error: error.message });
        }
        return;
      }
      if (['/api/runtime?view=overview', '/api/runtime?view=attention'].includes(req.url) && req.method === 'GET')
        return json(200, await runtime.snapshot(
          undefined, req.headers['x-convoy-client'], requestIdentity.principal,
          { view: req.url.endsWith('attention') ? 'attention' : 'overview' },
        ));
      if (
        /^\/api\/runtime(?:\/(?:\d{1,10}|chat-[a-f0-9-]{36}))?$/.test(req.url ?? '') &&
        req.method === 'GET'
      )
        return json(
          200,
          await runtime.snapshot(
            req.url.split('/')[3],
            req.headers['x-convoy-client'],
            requestIdentity.principal,
          ),
        );
      if (
        (req.url === '/api/runtime' ||
          req.url === '/runner-enrollments' ||
          req.url.startsWith('/api/auth/') ||
          req.url.startsWith('/auth/')) &&
        req.method === 'POST'
      ) {
        const limit =
          req.url === '/api/runtime'
            ? 6 * 1024 * 1024
            : req.url === '/runner-enrollments'
              ? 64 * 1024
              : 250000;
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (Buffer.byteLength(body) > limit) return json(413, { error: 'Request too large.' });
        }
        let value;
        try {
          value = JSON.parse(body);
        } catch {
          return json(400, { error: 'Invalid JSON.' });
        }
        try {
          if (req.url === '/api/runtime') {
            // A plugin sign-in returns to the page that started it. The dev proxy passes the browser's
            // origin along; only an allowed origin or this computer's own (loopback) is used.
            if (value?.action === 'startPluginSignIn') {
              const web = req.headers['x-convoy-web-origin'] ?? req.headers.origin;
              const trusted = typeof web === 'string' && (matches(access.origin, web) || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(web));
              if (trusted) value.origin = web;
              else delete value.origin;
            }
            if (
              !['attachContext', 'attachTicketFile', 'attachProjectFile', 'createSkillSource', 'saveSkillSource'].includes(value.action) &&
              Buffer.byteLength(body) > 250000
            )
              return json(413, { error: 'Request too large.' });
            return json(200, {
              ok: true,
              result: await runtime.command(value, requestIdentity.principal),
            });
          }
          if (req.url === '/runner-enrollments') {
            if (!runnerEnrollment?.redeem) return json(404, { error: 'Not found.' });
            return json(200, await runnerEnrollment.redeem(value));
          }
          if (req.url === '/auth/bootstrap' || req.url === '/auth/session') {
            if (req.url === '/auth/bootstrap' && !access.allowBootstrap)
              return json(404, { error: 'Not found.' });
            if (
              req.url === '/auth/bootstrap' &&
              access.bootstrapToken &&
              !sameSecret(value.bootstrapToken, access.bootstrapToken)
            )
              return json(403, { error: 'Bootstrap authorization is invalid.' });
            const method = req.url === '/auth/bootstrap' ? 'bootstrap' : 'login';
            if (!identitySessions?.[method]) return json(404, { error: 'Not found.' });
            if (value.transport === 'cookie' && !req.headers.origin)
              return json(403, { error: 'A trusted origin is required for browser login.' });
            if (
              value.transport === 'cookie' &&
              access.requireAuthentication &&
              !access.secureCookies
            )
              return json(400, { error: 'Secure cookies are required for remote browser login.' });
            const { bootstrapToken: _bootstrapToken, ...sessionInput } = value;
            const issued = sessionResponse(
              await identitySessions[method](sessionInput),
              value.transport,
              Boolean(access.secureCookies),
            );
            return json(200, issued.body, issued.headers);
          }
          if (req.url === '/auth/logout') {
            if (!identitySessions?.logout || !requestIdentity.credential)
              return json(401, { error: 'Authentication required.' });
            await identitySessions.logout(requestIdentity);
            return json(
              200,
              { ok: true },
              {
                'Set-Cookie': clearSessionCookie(Boolean(access.secureCookies)),
              },
            );
          }
          if (req.url === '/api/auth/connect')
            return json(410, {
              error: 'Local CLI credential import was removed. Sign in through Convoy.',
            });
          const method = { '/api/auth/login': 'login', '/api/auth/disconnect': 'disconnect' }[
            req.url
          ];
          if (!method) return json(404, { error: 'Not found.' });
          return json(200, await auth[method]());
        } catch (error) {
          const recoverable=['CONFLICT','UNCERTAIN'].includes(error.code);
          return json(recoverable ? 409 : 400, { error: error.message, ...(recoverable ? {code:error.code} : {}) });
        }
      }
      if (req.url === '/identity' && req.method === 'GET') {
        if (!identitySessions?.identity || !requestIdentity.principal)
          return json(401, { error: 'Authentication required.' });
        return json(200, stripCredentials(await identitySessions.identity(requestIdentity)));
      }
      if (req.url === '/api/status' && req.method === 'GET') {
        const snapshot = await runtime.snapshot(undefined, undefined, requestIdentity.principal);
        return json(200, { connected: snapshot.auth.connected, models: snapshot.models });
      }
      if (req.url === '/api/connect' || req.url.startsWith('/api/conversations/'))
        return json(410, {
          error: 'This legacy endpoint was removed. Use the durable runtime API.',
        });
      return json(404, { error: 'Not found.' });
    } catch {
      if (!res.headersSent) json(500, { error: 'Local backend error.' });
      else res.end();
    }
  });
}

/**
 * The listener AI apps (Claude, ChatGPT) reach through a public tunnel. It serves only MCP and
 * its OAuth sign-in, whatever Host a request names, and MCP there always needs a token from
 * that sign-in, even when the local daemon needs no login. Nothing else in Convoy is reachable
 * through it.
 */
export function createConnectorApp({ runtime, identitySessions, connector }) {
  if (!runtime || !identitySessions?.authenticate || !connector?.origin || !connector.auth)
    throw new Error('The connector listener requires runtime, identity and connector ports.');
  const challenge = { 'WWW-Authenticate': connectorChallenge(connector.origin) };
  return createServer(async (req, res) => {
    const json = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
      res.end(JSON.stringify(data));
      return true;
    };
    try {
      if (req.headers.origin && req.headers.origin !== connector.origin)
        return json(403, { error: 'Client origin is not allowed.' });
      if (await serveConnectorOAuth(req, res, connector.auth, connector.origin, json)) return;
      if (!/^\/mcp\/?(?:\?.*)?$/.test(req.url ?? '')) return json(404, { error: 'Not found.' });
      let identity;
      try {
        if (req.headers.cookie) throw new Error('Cookies are not accepted here.');
        identity = await resolveRequestIdentity(req, identitySessions, true);
        // Only tokens issued to AI apps are accepted here, never a person's own login.
        if (!identity.session?.scope) throw new Error('A connector token is required.');
      } catch {
        return json(401, { error: 'invalid_token' }, challenge);
      }
      if (
        req.method === 'POST' &&
        !/^application\/json\s*(?:;\s*charset=utf-8\s*)?$/i.test(req.headers['content-type'] ?? '')
      )
        return json(415, { error: 'JSON required.' });
      return await serveMcp(req, res, runtime, identity.principal, json, identity.session.scope);
    } catch {
      if (!res.headersSent) json(500, { error: 'Local backend error.' });
      else res.end();
    }
  });
}

/** Tells an AI app where to find Convoy's OAuth metadata for `/mcp`. */
function connectorChallenge(origin) {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="convoy"`;
}

function matches(expression, value) {
  expression.lastIndex = 0;
  return expression.test(value);
}

function sameSecret(presented, expected) {
  if (typeof presented !== 'string' || typeof expected !== 'string') return false;
  const left = Buffer.from(presented);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
