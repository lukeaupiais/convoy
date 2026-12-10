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
