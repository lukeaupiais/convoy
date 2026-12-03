import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const ENTRY_PATH = '/__convoy_preview';
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const TICKET_MS = 60_000;
// Convoy's own cookies share the host with every preview port, so the app never sees them.
const PRIVATE_COOKIE = /^(convoy_session|convoy_preview_\d+)$/u;

// Code's address bar follows the app, and its back and forward buttons drive the app's
// history: a cross-origin frame can't be read, so each page reports where it is.
const LOCATION_SCRIPT = `<script>(()=>{const at=()=>parent.postMessage({convoyPreview:location.pathname+location.search+location.hash},'*');for(const k of['pushState','replaceState']){const f=history[k];history[k]=function(...a){const r=f.apply(this,a);at();return r}}addEventListener('popstate',at);addEventListener('hashchange',at);addEventListener('message',e=>{const d=e.data&&e.data.convoyPreview;if(e.source===parent&&(d==='back'||d==='forward'))history[d]()});at()})()</script>`;

/** Adds the location script at the start of the document's head, keeping its doctype first. */
export function withLocationScript(html) {
  const anchor = [/<head[^>]*>/iu, /<html[^>]*>/iu, /<!doctype[^>]*>/iu]
    .map((pattern) => pattern.exec(html))
    .find(Boolean);
  if (!anchor) return LOCATION_SCRIPT + html;
  const at = anchor.index + anchor[0].length;
  return html.slice(0, at) + LOCATION_SCRIPT + html.slice(at);
}

function page(res, status, message) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
  const text = message.replace(/[&<>"]/gu, (c) => `&#${c.charCodeAt(0)};`);
  res.end(
    `<!doctype html><meta charset="utf-8"><body style="font:14px system-ui;color:#555;padding:40px">${text}</body>`,
  );
}

const same = (a, b) =>
  typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function cookies(header = '') {
  return header
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => [part.slice(0, part.indexOf('=')).trim(), part]);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('This request is too large to preview.'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(size ? Buffer.concat(chunks).toString('base64') : undefined));
    req.on('error', reject);
  });
}

/**
 * Serves each app preview from its own listener, so the app runs on an origin of its own
 * and never on Convoy's. The first visit carries a one-time ticket that sets a cookie for
 * that listener; every other request without the cookie is refused.
 */
export function createPreviews({ listenHost = '127.0.0.1', hostname = '127.0.0.1', idleMs = 3_600_000 } = {}) {
  const previews = new Map();

  function close(key) {
    const preview = previews.get(key);
    if (!preview) return;
    previews.delete(key);
    clearTimeout(preview.idle);
    preview.server.closeAllConnections();
    preview.server.close();
  }
  function touch(preview) {
    clearTimeout(preview.idle);
    preview.idle = setTimeout(() => close(preview.key), idleMs);
    preview.idle.unref?.();
  }

  async function handle(preview, req, res) {
    const [host, port] = (req.headers.host ?? '').split(/:(?=\d+$)/u);
    if (Number(port) !== preview.port || ![hostname, 'localhost', '127.0.0.1'].includes(host))
      return page(res, 403, 'This preview address isn’t allowed.');
    const url = new URL(req.url, 'http://preview');
    const cookieName = `convoy_preview_${preview.port}`;
    if (url.pathname === ENTRY_PATH) {
      const ticket = url.searchParams.get('ticket') ?? '';
      const expires = preview.tickets.get(ticket);
      preview.tickets.delete(ticket);
      if (!expires || expires < Date.now()) return page(res, 403, 'This preview link has expired. Open it again from Code.');
      const next = url.searchParams.get('path') ?? '/';
      res.writeHead(302, {
        Location: next.startsWith('/') && !next.startsWith('//') ? next : '/',
        'Set-Cookie': `${cookieName}=${preview.secret}; Path=/; HttpOnly; SameSite=Lax`,
        'Cache-Control': 'no-store',
      });
      return res.end();
    }
    const jar = cookies(req.headers.cookie);
    if (!same(jar.find(([name]) => name === cookieName)?.[1].slice(cookieName.length + 1), preview.secret))
      return page(res, 403, 'Open this preview from Code.');
    touch(preview);
    const headers = { ...req.headers };
    const appCookies = jar.filter(([name]) => !PRIVATE_COOKIE.test(name)).map(([, part]) => part);
    if (appCookies.length) headers.cookie = appCookies.join('; ');
    else delete headers.cookie;
    // Pages shown in Code come back uncompressed so the location script can be added.
    const framed = req.headers['sec-fetch-dest'] === 'iframe';
    if (framed) delete headers['accept-encoding'];
    try {
      const sent = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
      const answer = await preview.forward({ method: req.method, path: req.url, headers, body: sent });
      let body = Buffer.from(answer.body, 'base64');
      const html = answer.headers.some(
        ([name, value]) => name.toLowerCase() === 'content-type' && /^text\/html/iu.test(value),
      );
      const encoded = answer.headers.some(([name]) => name.toLowerCase() === 'content-encoding');
      if (framed && html && !encoded) body = Buffer.from(withLocationScript(body.toString('utf8')));
      for (const [name, value] of answer.headers) {
        const lower = name.toLowerCase();
        if (lower === 'set-cookie' && PRIVATE_COOKIE.test(value.split('=')[0].trim())) continue;
        const existing = res.getHeader(name);
        if (existing === undefined) res.setHeader(name, value);
        else res.setHeader(name, [].concat(existing, value));
      }
      // Without its own caching rules a page isn't cached, so a reload after a save shows the change.
      if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Content-Length', body.length);
      res.writeHead(answer.status);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      if (!res.headersSent) page(res, 502, error instanceof Error ? error.message : 'The app didn’t answer.');
      else res.destroy();
    }
  }

  return {
    /** Opens (or reuses) the preview for a key and returns a one-time address that enters it. */
    async open({ key, forward, path = '/' }) {
      let preview = previews.get(key);
      if (!preview) {
        const server = createServer((req, res) => void handle(preview, req, res));
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, listenHost, () => {
            server.off('error', reject);
            resolve();
          });
        });
        preview = { key, server, port: server.address().port, secret: randomBytes(32).toString('hex'), tickets: new Map() };
        previews.set(key, preview);
      }
      preview.forward = forward;
      touch(preview);
      for (const [old, expires] of preview.tickets) if (expires < Date.now()) preview.tickets.delete(old);
      const ticket = randomBytes(24).toString('hex');
      preview.tickets.set(ticket, Date.now() + TICKET_MS);
      const origin = `http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${preview.port}`;
      return {
        origin,
        url: `${origin}${ENTRY_PATH}?ticket=${ticket}&path=${encodeURIComponent(path)}`,
      };
    },
    close,
    closeAll() {
      for (const key of [...previews.keys()]) close(key);
    },
  };
}
