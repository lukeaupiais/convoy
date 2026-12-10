# Use Convoy from Claude, ChatGPT and other agents (MCP)

Convoy includes a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI
assistant can find, open, create and update tickets, follow workflow runs and hand tickets to
agents for you. Every call runs as your own
Convoy login, with your permissions.

## Tools

| Tool | What it does |
| --- | --- |
| `list_projects` | Projects you can see, with their statuses and work types |
| `search_tickets` | Find tickets by text, project, status or assignee (`me`, `unassigned`, an agent or a teammate) |
| `get_ticket` | One ticket in full: fields, description, sub-tasks and comments |
| `create_ticket` | New ticket, optionally as a sub-task, with status, priority, type and assignee |
| `update_ticket` | Move to another status, reassign, or edit title, description, priority, type, parent or dates |
| `add_comment` | Comment on a ticket |
| `list_workflows` | Workflows a project can run, with their steps and the default marked |
| `list_runs` | Workflow runs, the ones waiting on a person first; filter by project, ticket or `needsYou` |
| `get_run` | One run: its state, current step, steps so far, and why it failed or what it is asking |
| `hand_to_agent` | Assign a ticket to a coding agent and start its run, as assigning an agent in Convoy does |

Read tools are marked read-only, so clients such as ChatGPT ask before the others run.

## Local agents (stdio)

Claude Desktop, Claude Code, Codex and most other MCP clients can start Convoy's server as a
local command. It talks to the Convoy at `CONVOY_URL` (default `http://127.0.0.1:4317`), or to
the deployment of your current `convoy connect` profile, with the same login as the CLI. For a
deployment that needs a token without a saved profile, set `CONVOY_TOKEN`.

Claude Code:

```sh
claude mcp add convoy -- node /path/to/convoy/apps/cli/src/cli.mjs mcp
```

Claude Desktop (`claude_desktop_config.json`), Cursor and similar clients:

```json
{
  "mcpServers": {
    "convoy": {
      "command": "node",
      "args": ["/path/to/convoy/apps/cli/src/cli.mjs", "mcp"],
      "env": { "CONVOY_URL": "http://127.0.0.1:4317" }
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.convoy]
command = "node"
args = ["/path/to/convoy/apps/cli/src/cli.mjs", "mcp"]
```

Run it with `node`, not `npm run`: npm prints a banner on stdout, which the protocol owns.

## Agents that connect by URL (Streamable HTTP)

The daemon also serves the same tools at `/mcp`, for clients that take a server URL, such as
Claude Code (`claude mcp add --transport http convoy http://127.0.0.1:4317/mcp`). It is
stateless: each POST carries one JSON-RPC message and gets a JSON reply. Requests pass the same
host, origin and login checks as the rest of the API, so a deployment that requires sign-in
needs `Authorization: Bearer <token>`, and each tool runs as that login.

## Claude and ChatGPT on the web (custom connectors)

claude.ai and ChatGPT reach MCP servers from the internet and sign in with OAuth.

A deployment at a public HTTPS origin (`CONVOY_PUBLIC_ORIGIN`) serves the sign-in on that
origin, so the connector URL is `https://<your Convoy>/mcp`; skip to step 3.

A Convoy on loopback serves both on a separate listener that a public HTTPS tunnel points at.
That listener serves only `/mcp` and its sign-in, whatever host a request names, and `/mcp`
there always needs a token from that sign-in, even when your local Convoy needs no login.

1. Publish the listener (default `127.0.0.1:4318`) over HTTPS. With Tailscale Funnel:
   `tailscale funnel --bg --https=8443 http://127.0.0.1:4318`. Any HTTPS tunnel works.
2. Start Convoy with that public address:
   `CONVOY_CONNECTOR_ORIGIN=https://<machine>.<tailnet>.ts.net:8443` (and optionally
   `CONVOY_CONNECTOR_PORT`).
3. In Claude (Settings, Connectors, Add custom connector) or ChatGPT (Settings, Apps and
   connectors, developer mode, Create), enter `https://<that address>/mcp` and leave the OAuth
   fields empty. Both register themselves, either by dynamic client registration or with a
   client ID metadata document (an HTTPS client_id that Convoy reads from a public host).
4. On a public deployment where you're signed in to Convoy in the same browser, the sign-in
   page shows who you are and Connect approves the app. Otherwise it asks for a connection
   code: make one in Convoy (Settings, AI apps, Get a connection code). It works once and
   lasts ten minutes. Without the page, the runtime command `createConnectionCode` makes one
   too. Either way, choose what the app can do: read and change tickets and start runs, or
   only read. A read-only app is offered only the read tools.

The app then works as you, refreshed automatically. Its token works only on `/mcp`: the rest of
the API refuses it, and the connector listener accepts no other token.
Connected apps are listed under Settings, AI apps, where Disconnect ends access at once.

## Organizations

Each organization decides what AI apps may do with its projects, with the `aiApps` rule of its
organization-wide policy: `off`, `read` or `write`. A personal organization allows `write`
until it says otherwise; a team or enterprise organization allows nothing until an admin turns
AI apps on (runtime command `setAiAppAccess` with `access: 'read'`, for example). An AI
app never sees a project that is off, and can only read one that is `read`, whatever access
the person gave it. These limits apply to tokens issued to AI apps, not to a person's own
login used with `/mcp`.

Organization admins also see every member's connected apps in the snapshot
(`aiAppAdministration`) and can end one with `disconnectConnectedApp` and the
`organizationId`. Policy changes and disconnects are written to the security audit log.
