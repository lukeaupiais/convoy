# Use Convoy from Claude, ChatGPT and other agents (MCP)

Convoy includes a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI
assistant can find, open, create and update tickets for you. Every call runs as your own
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
