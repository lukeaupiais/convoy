# Code workbench spec

Status: Proposed.

## Purpose

Developers should be able to read, edit and run a project's code without leaving
Convoy. The reference is VS Code: a file tree, editor tabs, a terminal panel and
a status bar with the branch. Code is the project's repository. It isn't an
agent view: talking to agents, approving and requesting changes stay in chat,
runs and the review page.

## Decision

- **Code is a project view.** A project whose runner holds its repository gets
  a **Code** item in the sidebar. Projects without one don't show it, so people
  who never write code never see it.
- **Each person gets their own workspace.** Opening Code provisions a Git
  worktree of the project's repository for that person, on the same runner and
  under the same placement rules as agent work. It is reused on every later
  visit.
- **The workspace is a session of kind `code`.** It has no agent, no chat and no
  workflow, so it never appears in Chat, Runs or the Inbox. Being a session
  means the existing control lease, execution grant, channel grants, audit and
  restart reconciliation apply unchanged. Nothing about runner authority is new.
- **Agents appear only as branches.** The branch picker lists the branches
  agents are working on, with their ticket. Picking one opens that agent's
  worktree read-only. Nothing in Code controls an agent.
- **Embed proven tools.** The editor is CodeMirror 6 and the terminal is
  xterm.js. Convoy doesn't build either.

## Layout

The sidebar, a file tree (with a Source control section at its foot that only
appears when the workspace has changes), editor tabs with a breadcrumb, a
collapsible Terminal panel and a status bar with the branch and cursor
position. The approved mockup is the reference.

## Authority

A code workspace resolves its execution grant like any session: from the
project's execution profile against the chosen runner. On a contained runner
the terminal has no network and Git metadata is read-only, so commits, fetches
and branch switches fail there. That is the current runner contract, not a
Code limitation. A trusted runner with a full-access profile gives a normal
shell.

File tools keep their workspace path and stale-write guards. A write names the
content hash it replaces and fails if the file changed since it was read.

## Commands

- `openCode { projectId, client }` returns the person's code session for the
  project, creating it and acquiring the control lease when needed. It
  provisions the workspace and returns once the worktree exists.
- `listFiles { sessionId, path }` lists one directory of the worktree.
- `readFile { sessionId, path }` returns the text and its content hash.
- `writeFile { sessionId, path, content, baseHash }` saves a file. Only the
  workspace's owner, holding the lease, can write.
- `writeTerminal { sessionId, terminalId, input }` sends keystrokes to a
  terminal opened with the existing `openTerminal`. Output keeps using
  `readTerminalOutput`.
- Workspace changes reuse the existing `diff` session command. Its result also
  says how the branch stands against its remote (`sync`: upstream, ahead,
  behind).
- `changeFiles { sessionId, operation, path, to }` makes a folder (`mkdir`),
  renames or moves a file or folder to `to` (`move`), or deletes one
  (`delete`), for the explorer. A new file is an empty `writeFile`.
- `commitCode { sessionId, message }` commits every change in the workspace, as
  VS Code does when nothing is staged.
- `pushCode { sessionId }` pushes the branch. The first push publishes it to
  origin under its own name and sets it as the upstream.

`listFiles`, `readFile` and `diff` also accept an agent's session in the same
project, read-only, for the branch picker.

## Commit and push

The Source control section works like VS Code's: a message box and Commit while
the workspace has changes, then Publish branch (or Push with the number of
commits) once there are commits the remote doesn't have. The status bar shows
`↓ ↑` counts beside the branch once it is published.

Commit and push are the person's explicit actions, so the runner runs Git
itself, outside the sandbox, with the computer's own Git identity and
credentials, on contained runners too. Repository hooks stay disabled, so
opening Code never runs code from the repository. Only the workspace's owner,
holding its lease, can commit or push; agent branches stay read-only.

## Extensions

An Extensions view beside the file tree works like VS Code's: search, Installed,
Available, and a folded Built-in list of the languages Code highlights. Each
extension opens as an editor tab with Install, Disable and Uninstall.

Extensions are a curated catalog of open-source CodeMirror packages that ship
with Convoy and load only once installed: keymaps (Vim, Emacs), colour themes and
editor features. They run in the browser and never touch the workspace or the
runner. VS Code marketplace extensions are not supported, because they need VS
Code's own extension host. Installs belong to the person and are kept in their
browser, as VS Code keeps them per machine.

## Out of scope

Pulling, switching and renaming your own branches from the UI, marketplace extensions,
search across files, and more than one terminal. Language servers are
described in [Language servers in Code](language-servers-spec.md). Each can be
added later behind the same view.
