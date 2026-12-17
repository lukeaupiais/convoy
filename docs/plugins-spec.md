# Convoy plugins: one plugin for all of Convoy

A plugin belongs to all of Convoy, not to one page. One install gives agents and
chats its tools and skills, adds panels to tickets and workflow runs, and gives
Code views, commands and language servers. Plugins are installed and managed in
one place, Settings › Plugins, and each plugin's page lists every place it shows
up, with an on/off switch for each.

The package format stays the one Claude Code, Codex and the portable
`plugin.json` share (skills, MCP servers, hooks, commands, agents). What only
Convoy understands goes under `extensions["dev.convoy"]`, which other hosts
ignore.

## Places

| Place | What the plugin brings there | Comes from |
| --- | --- | --- |
| `agents` | Tools, skills and hooks for agents in runs and for people in chats | `mcpServers`, `skills`, `hooks` |
| `ticket` | A panel on each ticket | `dev.convoy.surfaces.ticket` |
| `run` | A panel on each workflow run | `dev.convoy.surfaces.run` |
| `code` | Views beside the code, Command Palette commands, language servers | `dev.convoy.code`, `lspServers` |

A place only appears on the plugin page when the plugin brings something there.
Every place is on when the plugin is installed. Turning a place off hides
everything the plugin adds there and nothing else: turning `code` off keeps the
plugin's tools for agents.

## Code

```json
{
  "extensions": {
    "dev.convoy": {
      "code": {
        "views": [
          {
            "id": "system",
            "title": "System",
            "command": ["deepthought-graph", "view", "--port", "${port}", "--workspaces", "${workspaceFolder}"],
            "path": "/embedded/index.html"
          }
        ],
        "commands": [
          { "id": "callers", "title": "Show callers", "tool": "callers", "arguments": { "symbol": "${symbol}", "file": "${file}" } }
        ]
      }
    }
  }
}
```

- **Views.** Each view is a web page the plugin serves from a process Convoy
  starts. Convoy picks a free loopback port, replaces `${port}` and
  `${workspaceFolder}`, starts the command with the plugin's folder and
  environment, waits for the port, and frames `path` beside the code the way an
  app preview is framed. The page is opened with `?host=` (the origin of the
  Convoy page that frames it, the only origin to post messages to) and
  `?workspace=` (the folder open in Code). The view gets an icon in Code's activity bar. One
  process runs per view and folder; it is stopped when the folder closes or the
  runner stops. A view that speaks the System view messages (`ready`,
  `openFile`, `cursor`, see `apps/web/src/features/code/system-view.ts`) can
  open files in Code and follow the cursor.
- **Commands.** Each command calls one of the plugin's own MCP tools (`server`
  picks the server when there are several) and shows the result in a bottom
  panel tab named after the plugin. `${file}`, `${line}`, `${symbol}` (the
  word under the cursor) and `${workspaceFolder}` are replaced in `arguments`.
  Commands appear in the Command Palette as "Plugin name: Title".
- **Language servers.** `lspServers` (or `.lsp.json`), in Claude Code's
  format: a server name maps to `command`, `args`, `env`,
  `extensionToLanguage`, `initializationOptions` and `settings`. Portable
  plugins put the same object at `extensions["dev.convoy"].lspServers`. Code
  starts a plugin's server for a file whose extension it lists, alongside
  Convoy's built-in servers. Only stdio is supported.

Code's own Extensions view keeps editor add-ons (keymaps, themes, Prettier).
It lists the plugins that add to Code under "From Convoy plugins", with a link
to their page in Settings.

## Where it runs

A plugin's processes run on the runner that holds the code: the computer with
the folder, an SSH runner, or a container. Its Code parts run only in a folder
the person trusted in Code, and only when the plugin has Full access: a
sandboxed plugin has no network, so nothing could reach its view. Variables the
plugin needs (for example `DEEPTHOUGHT_NEO4J_URI`) come from the runner's
environment, as for its MCP servers.

## State

The daemon keeps, per installed plugin, `places`: the places a person turned
off (`{ "code": false }`). The plugin summary lists `places` with what the
plugin brings to each. `setPluginPlace { name, place, enabled }` changes one.
