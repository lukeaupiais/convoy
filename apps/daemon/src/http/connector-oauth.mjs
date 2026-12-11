const MAX_BODY = 64 * 1024;
const authorizeFields = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
];

/** OAuth discovery for the MCP endpoint, as Claude and ChatGPT read it before signing in. */
export function protectedResourceMetadata(origin) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: ['convoy'],
    resource_name: 'Convoy',
  };
}

export function authorizationServerMetadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['convoy'],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  };
}

/**
 * Serves the OAuth routes for AI-app connectors at `origin`. Returns false when the request is
 * not one of them. Where Convoy's own web app shares the origin, `signedIn(req)` names the
 * person signed in to it in this browser, who approves the app with one click. Otherwise the
 * page asks for a connection code made in Convoy.
 */
export async function serveConnectorOAuth(req, res, connectorAuth, origin, json, signedIn) {
  const url = new URL(req.url ?? '/', origin);
  const path = url.pathname;
  if (req.method === 'GET' && /^\/\.well-known\/oauth-protected-resource(?:\/mcp)?$/.test(path))
    return json(200, protectedResourceMetadata(origin), { 'Cache-Control': 'public, max-age=300' });
  if (
    req.method === 'GET' &&
    /^\/\.well-known\/(?:oauth-authorization-server|openid-configuration)$/.test(path)
  )
    return json(200, authorizationServerMetadata(origin), {
      'Cache-Control': 'public, max-age=300',
    });
  const oauthFailure = (error) =>
    json(error.oauth ? (error.oauth === 'invalid_client' ? 401 : 400) : 500, {
      error: error.oauth ?? 'server_error',
      error_description: error.oauth ? error.message : 'Convoy could not finish this request.',
    });
  if (path === '/oauth/register' && req.method === 'POST') {
    try {
      return json(201, await connectorAuth.registerClient(JSON.parse(await body(req))));
    } catch (error) {
      return oauthFailure(
        error instanceof SyntaxError
          ? { oauth: 'invalid_client_metadata', message: 'Invalid JSON.' }
          : error,
      );
    }
  }
  if (path === '/oauth/token' && req.method === 'POST') {
    try {
      return json(
        200,
        await connectorAuth.token(Object.fromEntries(new URLSearchParams(await body(req)))),
        {
          Pragma: 'no-cache',
        },
      );
    } catch (error) {
      return oauthFailure(error);
    }
  }
  if (path === '/oauth/authorize' && (req.method === 'GET' || req.method === 'POST')) {
    const form = req.method === 'POST' ? new URLSearchParams(await body(req)) : url.searchParams;
    const input = Object.fromEntries(
      authorizeFields.map((field) => [field, form.get(field) ?? undefined]),
    );
    let app;
    try {
      app = await connectorAuth.checkAuthorization(input);
    } catch (error) {
      // Never redirect to a URI that has not been checked; show the problem instead.
      return page(res, 400, errorPage(error.message));
    }
    const person = signedIn ? await signedIn(req) : undefined;
    const view = { ...app, person, canSignIn: Boolean(signedIn), origin };
    if (req.method === 'GET') {
      // Convoy's login cookie is SameSite=Strict, so the browser leaves it off when another
      // site sends the person here. One reload from this page is same-site and carries it.
      if (signedIn && !person && !url.searchParams.has('same_site')) {
        const again = new URL(url);
        again.searchParams.set('same_site', '1');
        return page(res, 200, reloadPage(again.pathname + again.search));
      }
      return page(res, 200, signInPage(view, input), input.redirect_uri);
    }
    if (form.get('decision') === 'deny')
      return redirect(res, back(input, origin, { error: 'access_denied' }));
    const bySession = form.get('approver') === 'session';
    // A signed-in approval must come from this page, never from a form on another site.
    if (bySession && (!person || req.headers.origin !== origin))
      return page(res, 403, errorPage('Sign in to Convoy in this browser and try again.'));
    try {
      const target = await connectorAuth.approve(
        input,
        bySession ? { userId: person.userId } : { connectionCode: form.get('connection_code') },
        form.get('access') === 'read' ? 'read' : 'write',
      );
      target.searchParams.set('iss', origin);
      return redirect(res, target);
    } catch (error) {
      if (error.oauth !== 'access_denied') throw error;
      return page(res, 400, signInPage(view, input, error.message), input.redirect_uri);
    }
  }
  return false;
}

async function body(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > MAX_BODY)
      throw Object.assign(new Error('Request too large.'), { oauth: 'invalid_request' });
  }
  return text;
}

function back(input, origin, params) {
  const target = new URL(input.redirect_uri);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  if (input.state) target.searchParams.set('state', input.state);
  target.searchParams.set('iss', origin);
  return target;
}

function redirect(res, target) {
  res.writeHead(302, { Location: target.toString(), 'Cache-Control': 'no-store' });
  res.end();
  return true;
}

/**
 * Sends an HTML page. `returnTo` is the app's checked redirect URI: browsers apply form-action
 * to the redirect that follows a form post, so its origin must be allowed too.
 */
function page(res, status, html, returnTo) {
  const formAction = returnTo ? `'self' ${new URL(returnTo).origin}` : "'self'";
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'`,
    'X-Frame-Options': 'DENY',
    // Not no-referrer: under it Chrome sends `Origin: null` with the page's own form posts,
    // which the origin check refuses. same-origin still sends nothing to other sites.
    'Referrer-Policy': 'same-origin',
  });
  res.end(html);
  return true;
}

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const style = `body{font:16px/1.5 system-ui,sans-serif;background:#f6f3ec;color:#1d2a33;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border:1px solid #d9d2c3;border-radius:10px;padding:28px 32px;max-width:420px}
h1{font-size:20px;margin:0 0 8px}p{margin:0 0 16px;color:#4a5560}label{display:block;font-weight:600;margin-bottom:6px}
input[type=text]{width:100%;box-sizing:border-box;font:600 20px/1 ui-monospace,monospace;letter-spacing:2px;padding:10px;border:1px solid #b9b2a3;border-radius:6px;text-transform:uppercase}
.row{display:flex;gap:8px;margin-top:16px}button{font:inherit;padding:8px 16px;border-radius:6px;border:1px solid #b9b2a3;background:#fff;cursor:pointer}
button[value=allow]{background:#1d4e5f;border-color:#1d4e5f;color:#fff}.error{color:#a3261c;font-weight:600}
fieldset{border:0;padding:0;margin:16px 0 0}legend{font-weight:600;margin-bottom:6px;padding:0}label.choice{font-weight:400;display:flex;gap:8px;align-items:baseline}`;

function signInPage({ clientName, returnHost, person, canSignIn, origin }, input, error) {
  const hidden = authorizeFields
    .filter((field) => input[field] !== undefined)
    .map((field) => `<input type="hidden" name="${field}" value="${escape(input[field])}">`)
    .join('');
  const access = `<fieldset><legend>What it can do</legend>
<label class="choice"><input type="radio" name="access" value="write" checked> Read and change tickets, and start agent runs</label>
<label class="choice"><input type="radio" name="access" value="read"> Only read tickets and runs</label>
</fieldset>`;
  const buttons = `<div class="row"><button type="submit" name="decision" value="allow">Connect</button><button type="submit" name="decision" value="deny">Cancel</button></div>`;
  const approval = person
    ? `<p>You're signed in to Convoy as <strong>${escape(person.name ?? 'yourself')}</strong>.</p>
<form method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="approver" value="session">
${access}
${buttons}
</form>`
    : `${canSignIn ? `<p><a href="${escape(origin)}/" target="_blank" rel="noopener">Sign in to Convoy</a>, then reload this page. Or use a connection code: in Convoy, open Settings, then AI apps, and choose Get a connection code.</p>` : `<p>In Convoy, open Settings, then AI apps, and choose Get a connection code.</p>`}
<form method="post" action="/oauth/authorize">${hidden}
<label for="code">Connection code</label><input id="code" type="text" name="connection_code" autocomplete="one-time-code" autofocus placeholder="ABCD-EFGH">
${access}
${buttons}
</form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect ${escape(clientName)} to Convoy</title><style>${style}</style></head><body><main>
<h1>Connect ${escape(clientName)} to Convoy</h1>
<p>${escape(clientName)} will act as you in Convoy. After you connect, you go back to <strong>${escape(returnHost)}</strong>; if you don't recognise it, cancel.</p>
${error ? `<p class="error">${escape(error)}</p>` : ''}
${approval}
</main></body></html>`;
}

/** Reloads the page from itself, so the browser sends Convoy's same-site login cookie. */
function reloadPage(target) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${escape(target)}"><title>Convoy</title><style>${style}</style></head><body><main><p>Checking whether you're signed in to Convoy…</p><p><a href="${escape(target)}">Continue</a></p></main></body></html>`;
}

function errorPage(message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Convoy</title><style>${style}</style></head><body><main><h1>This connection link doesn't work</h1><p>${escape(message)}</p><p>Start connecting again from the app.</p></main></body></html>`;
}
