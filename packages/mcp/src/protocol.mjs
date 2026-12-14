/**
 * A tools-only Model Context Protocol server, independent of transport. It speaks both eras:
 * legacy clients open with `initialize` (2025-11-25 and earlier); modern clients (2026-07-28)
 * send their version in each request's `_meta` and may probe with `server/discover`.
 * Nothing is kept between requests, so one instance can serve stdio and stateless HTTP alike.
 */
export const MODERN_VERSIONS = ['2026-07-28'];
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SUPPORTED = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const SERVER_INFO_KEY = 'io.modelcontextprotocol/serverInfo';
const LIST_TTL_MS = 5 * 60 * 1000;

export class ToolInputError extends Error {}

/**
 * `resources` are static widget pages (MCP Apps). `tools` is a list of `{ name, title, description, inputSchema, annotations, run(args, context) }`.
 * `run` returns any JSON value; it is sent as text and as structured content.
 */
export function createMcpServer({ name, version, instructions, tools, resources = [] }) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const serverInfo = { name, title: 'Convoy', version };
  const capabilities = { tools: { listChanged: false }, ...(resources.length ? { resources: { listChanged: false } } : {}) };
  const listed = [...tools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ run: _run, ...tool }) => tool);

  function modernResult(result) {
    return { resultType: 'complete', ...result, _meta: { [SERVER_INFO_KEY]: serverInfo } };
  }

  async function callTool(params, context) {
    const tool = byName.get(params?.name);
    if (!tool) throw rpcError(-32602, `Unknown tool: ${String(params?.name)}`);
    const args = params.arguments ?? {};
    if (typeof args !== 'object' || Array.isArray(args))
      throw rpcError(-32602, 'Tool arguments must be an object.');
    try {
      const value = await tool.run(args, context);
      return {
        content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        structuredContent: Array.isArray(value) ? { items: value } : value,
        isError: false,
      };
    } catch (error) {
      // Tool failures go back to the model as results it can read and correct, not as protocol errors.
      return {
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
        isError: true,
      };
    }
  }

  /** Handles one parsed JSON-RPC message; returns the response, or undefined for a notification. */
  async function handle(message, context = {}) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
      return failure(message?.id ?? null, rpcError(-32600, 'Invalid request.'));
    const isNotification = !('id' in message);
    if (isNotification) return undefined;
    const { id, method, params = {} } = message;
    const requested = params?._meta?.[VERSION_KEY];
    const modern = method !== 'initialize' && typeof requested === 'string';
    try {
      if (modern && !SUPPORTED.includes(requested))
        throw rpcError(-32022, 'Unsupported protocol version', {
          supported: SUPPORTED,
          requested,
        });
      const wrap = modern ? modernResult : (result) => result;
      switch (method) {
        case 'initialize': {
          const asked = params.protocolVersion;
          return success(id, {
            protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
            capabilities,
            serverInfo,
            instructions,
          });
        }
        case 'server/discover':
          return success(
            id,
            modernResult({
              supportedVersions: SUPPORTED,
              capabilities,
              instructions,
              ttlMs: LIST_TTL_MS,
              cacheScope: 'private',
            }),
          );
        case 'ping':
          return success(id, {});
        case 'tools/list':
          return success(
            id,
            wrap(
              modern
                ? { tools: listed, ttlMs: LIST_TTL_MS, cacheScope: 'private' }
                : { tools: listed },
            ),
          );
        case 'tools/call':
          return success(id, wrap(await callTool(params, context)));
        // Resources are the server's MCP Apps widgets (ui:// pages), read by hosts that show them.
        case 'resources/list':
          return success(id, wrap({ resources: resources.map(({ text: _text, ...resource }) => resource) }));
        case 'resources/read': {
          const resource = resources.find((value) => value.uri === params?.uri);
          if (!resource) throw rpcError(-32002, 'Resource not found.');
          return success(id, wrap({ contents: [resource] }));
        }
        default:
          throw rpcError(-32601, `Method not found: ${method}`);
      }
    } catch (error) {
      if (error?.rpc) return failure(id, error);
      return failure(id, rpcError(-32603, 'Internal error.'));
    }
  }

  return { handle, tools: listed, serverInfo };
}

function rpcError(code, message, data) {
  return Object.assign(new Error(message), { rpc: true, code, ...(data ? { data } : {}) });
}

function success(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function failure(id, error) {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: error.code,
      message: error.message,
      ...(error.data ? { data: error.data } : {}),
    },
  };
}
