import { createConvoyMcp } from '../../../../packages/mcp/src/index.mjs';
import { guardAiApp } from './ai-app-guard.mjs';

const MAX_BODY = 1024 * 1024;
const CLIENT_ID = 'mcp-connector';
const versions = new Set(['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26']);

/**
 * Convoy's MCP server over Streamable HTTP at `/mcp`, for agents that connect by URL. It is
 * stateless: every POST carries one JSON-RPC message and gets a JSON reply, and each tool runs
 * as the request's own principal. There is no server-to-client stream, so GET is refused.
 * A token scoped `mcp:read` sees and runs only the read-only tools. A token issued to an AI
 * app (any scope) also gets only what each project's organization allows AI apps.
 */
export async function serveMcp(req, res, runtime, principal, json, scope) {
  if (req.method !== 'POST')
    return json(405, { error: 'Send MCP requests with POST.' }, { Allow: 'POST' });
  const version = req.headers['mcp-protocol-version'];
  if (version !== undefined && !versions.has(version))
    return json(400, {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32022,
        message: 'Unsupported protocol version',
        data: { supported: [...versions], requested: version },
      },
    });
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY) return json(413, { error: 'Request too large.' });
  }
  let message;
  try {
    message = JSON.parse(body);
  } catch {
    return json(400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error.' },
    });
  }
  const client = String(req.headers['x-convoy-client'] ?? CLIENT_ID);
  const api = {
    snapshot: () => runtime.snapshot(undefined, client, principal, { view: 'overview' }),
    command: (action, input) => runtime.command({ ...input, action, client }, principal),
    session: async (id) =>
      (await runtime.snapshot(id, client, principal)).sessions?.find(
        (session) => session.id === id,
      ),
  };
  const server = createConvoyMcp(scope ? guardAiApp(api, runtime.aiAppAccess()) : api, {
    readOnly: scope === 'mcp:read',
  });
  const response = await server.handle(message);
  if (!response) {
    res.writeHead(202, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  return json(200, response);
}
