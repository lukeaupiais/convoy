/**
 * Forwards one HTTP request from a person's app preview to an app listening on the
 * runner's own loopback, the way VS Code forwards a port. The daemon serves the preview
 * from its own origin; this side only reaches 127.0.0.1 (or ::1) on the given port.
 */
import { request as httpRequest } from 'node:http';

// Responses travel back through the runner transport, whose frames are capped at 8 MB.
export const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
// Hop-by-hop headers belong to each connection, never to the forwarded request.
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

function checked(request) {
  const port = request.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a port from 1 to 65535.');
  const method = String(request.method ?? 'GET').toUpperCase();
  if (!METHODS.has(method)) throw new Error('Unsupported preview request method.');
  const path = request.path ?? '/';
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 8000 || /[\r\n]/u.test(path))
    throw new Error('Invalid preview path.');
  const headers = {};
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    const key = name.toLowerCase();
    if (typeof value !== 'string' || HOP_BY_HOP.has(key) || /[\r\n]/u.test(value)) continue;
    headers[key] = value;
  }
  const body = request.body ? Buffer.from(request.body, 'base64') : null;
  if (body && body.length > MAX_PREVIEW_BYTES) throw new Error('This request is too large to preview.');
  return { port, method, path, headers, body };
}

function attempt(host, { port, method, path, headers, body }, signal) {
  return new Promise((resolvePromise, reject) => {
    const outgoing = httpRequest(
      {
        host,
        port,
        method,
        path,
        // Dev servers accept localhost by name; the app sees the address it would in a browser.
        headers: { ...headers, host: `localhost:${port}`, ...(body ? { 'content-length': body.length } : {}) },
        timeout: TIMEOUT_MS,
        signal,
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_PREVIEW_BYTES) {
            response.destroy();
            reject(new Error('This response is larger than 5 MB, too large to preview.'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => {
          const responseHeaders = [];
          for (let i = 0; i < response.rawHeaders.length; i += 2) {
            const name = response.rawHeaders[i];
            if (!HOP_BY_HOP.has(name.toLowerCase())) responseHeaders.push([name, response.rawHeaders[i + 1]]);
          }
          resolvePromise({
            status: response.statusCode,
            headers: responseHeaders,
            body: Buffer.concat(chunks).toString('base64'),
          });
        });
      },
    );
    outgoing.on('timeout', () => outgoing.destroy(new Error('The app took longer than 30 seconds to answer.')));
    outgoing.on('error', reject);
    outgoing.end(body ?? undefined);
  });
}

/**
 * Sends a preview request to an app the workspace's terminal started. That app listens on
 * the computer's loopback only when the terminal runs directly on it, with full access.
 */
export function previewFetch(request, signal) {
  if (request.accessMode !== 'trusted') throw new Error('Previews need a runner with full access.');
  return loopbackFetch(request, signal);
}

/** Sends the request to 127.0.0.1:port; tries IPv6 loopback when nothing listens on IPv4. */
export async function loopbackFetch(request, signal) {
  const forwarded = checked(request);
  try {
    return await attempt('127.0.0.1', forwarded, signal);
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error;
    try {
      return await attempt('::1', forwarded, signal);
    } catch (second) {
      // Refused, or no IPv6 on this computer: either way nothing answers on that port.
      if (second.code) throw new Error(`Nothing is running on port ${forwarded.port}.`);
      throw second;
    }
  }
}
