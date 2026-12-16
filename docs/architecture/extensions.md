# Plugins as agent tools

Agent tools beyond Convoy's built-in ones come from plugins (Claude, Codex or
portable format) added in Settings > Plugins. Convoy never loads plugin code
into the daemon. A plugin is pinned to an exact revision (a content digest) on
the runner it was added to, and its MCP servers are started from those pinned
files only: a request can name a server and tool, never a command or URL.

Each MCP tool becomes an agent tool named `<plugin>__<tool>`. A tool that marks
itself read-only (`readOnlyHint`) runs without asking; any other tool asks
first. A server that runs from the plugin's files serves sessions on the
plugin's own runner. A remote server that people sign in to touches no files,
so every session in the organization reaches it through the plugin's runner,
with the signed-in person's token. Results are correlated to the call and kept
in the normal audit stream. A lost transport after a possible mutation is
uncertain and requires explicit reconciliation; Convoy never auto-replays it.

Runner extension adapters, reviewed manifests published to the Library and
pinned in capability profiles, came before plugins. They were removed once
DeepThought, their only adapter, became a plugin.

## Plugin access

Plugins work like VS Code extensions: the commands a plugin runs on its runner
(stdio MCP servers and command hooks) run as the runner's user unless the plugin
is set to Sandboxed in Settings > Plugins. A sandboxed plugin's commands start
through Bubblewrap with no network, the system's `/usr` and the command's own
install folder read-only, the plugin's files read-only, its data folder writable,
the working folder read-only with `.env`, `.convoy`, `.codex` and `.ssh` hidden,
and only the environment the plugin declares. Remote MCP servers run elsewhere
and are unaffected. The daemon adds the setting to every plugin request, and an
SSH worker that predates it (`plugin-sandbox-v1`) refuses sandboxed requests
rather than ignoring them.
