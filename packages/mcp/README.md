# MCP package

Convoy's Model Context Protocol server, so Claude, ChatGPT and other MCP clients can work
with tickets. `protocol.mjs` is a small, transport-free JSON-RPC handler that answers both
legacy (`initialize`) and modern (per-request `_meta`, `server/discover`) clients and keeps no
state between requests. Tools only reach Convoy through the two ports given to
`createConvoyMcp(api)`: `snapshot()` and `command(action, input)`, so every call runs with the
caller's own permissions. Transports live with their applications: `convoy mcp` (stdio) in
the CLI. Tests live in `tests/modules/mcp.test.mjs`.
