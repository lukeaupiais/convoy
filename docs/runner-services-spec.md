# Runner services spec

Status: Proposed.

## Purpose

Some tools run beside a runner rather than inside one workspace: a system
viewer that reads every workspace on the computer, a documentation server, a
dashboard. A person wants them in Code next to their files, whichever project
is open and however that project's workspace is contained. App previews don't
fit: a preview is an app the workspace's own terminal started, so it follows
the terminal's authority and a contained workspace has none
([app preview spec](app-preview-spec.md)).

## Experience

- The runner's owner runs the tool on the runner's computer and declares it as
  a named service. Code's System View opens the `system-view` service beside the
  code, for any project on that runner.
- When no such service is declared or nothing answers, the pane says how to run
  and declare one.

## How it works

- The owner declares services in the runner's own environment:
  `CONVOY_RUNNER_SERVICES='{"system-view": 8765}'`, a name (lowercase letters,
  digits and dashes) for each port on the runner's loopback. Nothing a workspace
  or an agent runs can change the runner's environment, so a service can't be
  added from inside a workspace.
- `openService { sessionId, service, path? }` on the person's code session
  returns an address, served exactly as a preview is: a listener of its own, a
  one-time token, cookies stripped, the same size and time limits.
- The daemon forwards each request as `service_fetch`, and the runner sends it
  to the declared port on its own loopback. An undeclared name is refused.
- A service doesn't follow the workspace's terminal authority, since the
  workspace didn't start it, so a contained workspace can open one. Only the
  workspace's owner, holding its lease, can, and each request checks that again.

## Out of scope

Starting or stopping services from Convoy, declaring them in Convoy's settings,
listing them in Code, and WebSockets.
