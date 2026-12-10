# HTTP boundary

Owns request limits, origin/host checks, deployment-session authentication,
serialization, status codes, SSE, and mapping runtime errors to safe client
responses. It resolves a user or workload principal through an injected identity
session port and passes that principal to the control plane; it does not decide
whether the principal may perform a command.

Keep endpoints thin and test protocol behavior in acceptance tests. A remotely
reachable daemon must require authenticated device sessions and an explicit host,
origin, and secure-cookie policy. Provider login under `/api/auth/*` is separate
from Convoy deployment login under `/auth/*` and must never establish a Convoy
principal.

When the desktop bootstrap supplies a built static directory, this boundary serves
only the UI entry point and Vite assets after the same host/origin checks. API
routes keep their existing authentication and command policy.

`GET /api/runtime/live` is the browser's live channel (SSE), one per tab. It
takes up to four `view` params (`full`, `overview`, `attention` or
`session:<id>`, the same reads as `GET /api/runtime`) plus the browser's `client`
id. It sends a `snapshot` frame (`{ view, state }`) per view, then `patch` frames
(`{ view, set, unset }` of top-level keys) only when a save changes what that
view can read. A view it cannot read (a deleted session) gets an `unavailable`
frame instead of closing the connection.

`POST /mcp` serves Convoy's MCP tools (`packages/mcp`) over stateless Streamable
HTTP. It runs every tool as the request's principal through the same runtime
ports, after the same host, origin and authentication checks.

`createConnectorApp` is a second, loopback-only listener for AI apps (Claude,
ChatGPT) that a public tunnel points at. Whatever Host a request names, it
serves only `/mcp` and its OAuth routes (`connector-oauth.mjs`: discovery,
registration, a sign-in page that takes a one-time connection code, token), and
`/mcp` there always needs a bearer token from that sign-in.
