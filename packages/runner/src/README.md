# Runner source

`index.mjs` is the public package surface. Applications, scripts, and tests
must import runner capabilities through it so internal file layout can evolve
without leaking into every consumer.

- `runner-agent` implements repository and sandboxed file/shell operations.
- `command-supervisor` and `terminal-supervisor` own process lifecycles.
- `command-driver` converts streamed process state into one tool contract.
- `worker-rpc` is bounded bidirectional NDJSON framing.
- `agent-loop` coordinates provider/tool rounds without product policy.
- `ssh-transport` builds the shared hardened SSH invocation.
- `plugin-package` reads a Claude, Codex or portable (Agent Plugins) plugin
  folder into one record listing its skills, commands, agents, MCP servers and
  hooks. It lists components; it never runs them.
- `plugin-store` installs plugin packages from a runner folder or an HTTPS git
  URL into an immutable store, one folder per content digest.
- `plugin-mcp` is the MCP client for a pinned plugin's servers (stdio or
  HTTP). The command or URL always comes from the files on disk, never from
  the daemon's request; each call is one short-lived connection.
- `plugin-hooks` runs a pinned plugin's command hooks (Claude Code format).
- `plugin-catalog` reads Claude Code and Codex marketplace.json catalogs.
- `plugin-pack` writes one folder that Claude Code, Codex and Convoy all install.

Do not add ticket, board, workflow, or provider-account rules here.
