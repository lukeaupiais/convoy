# Language servers in Code

Status: Proposed.

## Purpose

Code should understand the files it opens the way VS Code does: completions while
typing, documentation on hover, errors underlined as you type, go to definition,
find references, rename, an outline of the open file and Format Document. VS Code
gets all of this from language servers, programs that speak the Language Server
Protocol (LSP). Code uses the same servers, so it understands a language exactly as
well as VS Code does.

## Decision

- **The editor speaks LSP itself.** CodeMirror's `@codemirror/lsp-client` turns
  server answers into completions, hover tooltips, signature help, squiggles, the
  references panel and rename. Convoy adds what that package leaves out: the
  Problems panel, the Outline and Go to Symbol.
- **Servers run next to the code.** A language server reads the whole repository,
  so it runs on the runner that holds the person's code workspace, rooted at the
  worktree. One server runs per workspace and language, started when the first file
  of that language opens.
- **Servers run with the terminal's authority.** A language server can run code from
  the repository (TypeScript plugins, Python environments, `go list`), so it gets
  exactly what the workspace's terminal gets: inside the sandbox on a contained
  runner, with no network, and directly on the computer on a trusted runner. Nothing
  about runner authority is new.
- **The browser relays messages.** LSP messages travel through runtime commands, as
  terminal input and output already do. A read waits up to 20 seconds for the
  server to say something, so answers arrive as soon as they exist without polling.
  These commands skip the runtime's command queue, as terminal reads do.

## Languages

| Language | Server | Where it comes from |
| --- | --- | --- |
| TypeScript, JavaScript | `typescript-language-server` | Ships with Convoy. Uses the repository's own TypeScript when it has one. |
| JSON, CSS, SCSS, Less, HTML | `vscode-langservers-extracted` | Ships with Convoy. |
| YAML | `yaml-language-server` | Ships with Convoy. |
| Python | `pyright` | Ships with Convoy. |
| Go | `gopls` | The runner's own, found on its `PATH`, as VS Code's Go extension does. |
| Rust | `rust-analyzer` | The runner's own, found on its `PATH`. |

A server found on the runner's `PATH` wins over the one Convoy ships, so a person's
own pinned version is used. On SSH runners only servers on the `PATH` are available,
because the portable worker carries no Node packages. A file whose language has no
server still opens with highlighting only, as today, and the status bar says so.

Plugins can bring language servers too (their `lspServers`, see
[plugins-spec.md](plugins-spec.md)). A plugin's server runs beside Convoy's own for the
file extensions it lists, from the pinned plugin on the folder's runner, only in a
folder you trust and only for a plugin with full access. The status bar shows each
server the open file uses.

## Commands

- `openLanguageServer { sessionId, language }` starts the workspace's server for a
  language, replacing one the same person started earlier (a reloaded page starts a
  fresh LSP connection). It returns `serverId` and `rootUri`, the URI the server
  knows the worktree by.
- `sendLanguageServer { sessionId, serverId, messages }` delivers JSON-RPC messages
  to the server in order.
- `readLanguageServer { sessionId, serverId, cursor, waitMs }` returns the messages
  the server sent after `cursor`, waiting up to `waitMs` for the first one, and
  whether the server is still running.
- `stopLanguageServer { sessionId, serverId }` stops it.

Only the workspace's owner, holding its lease, can use these, as for the terminal.
A server nobody has read from for two minutes stops by itself, so a closed tab never
leaves one running.

## Editor

- Completion, hover, signature help and squiggles appear as you type.
- F12 goes to definition, opening the file in a tab when it is another one.
  Shift+F12 lists references in a panel under the editor. F2 renames a symbol across
  the repository, opening the files it changes so they can be reviewed and saved.
- Shift+Alt+F formats the document with the language server. When the server can't
  format the language, the Prettier extension does it when installed.
- **Problems** is a tab in the bottom panel beside Terminal and Ports: every error
  and warning the servers reported, grouped by file, with counts in the tab and the
  status bar. Clicking one opens the file at that line.
- **Outline** is a folding section under the file tree listing the open file's
  symbols. Cmd+Shift+O (Ctrl+Shift+O) opens Go to Symbol, a quick pick of the same
  symbols that jumps to the one chosen.

## Out of scope

Language servers on an agent's branch opened read-only, workspace-wide symbol search
(Cmd+T), code actions and quick fixes, semantic highlighting, inlay hints, and
debugging. Each can be added later behind the same transport.
