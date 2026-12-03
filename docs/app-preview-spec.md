# App preview spec

Status: Proposed.

## Purpose

A developer who runs their app in Code's terminal should see it without leaving
Convoy. The reference is VS Code: it notices a port when a server starts,
lists it under **Ports**, and opens it in the Simple Browser, an editor tab
with back, forward, reload and an address bar. Convoy does the same.

## Experience

- **Ports.** When the terminal prints a local address such as
  `http://localhost:5173/`, Code adds the port to a **Ports** tab next to
  Terminal and shows a notice: "Your app on port 5173 is running", with
  **Preview** and **Open in new tab**. The address in the terminal is a link
  that opens the preview. The notice appears once per port.
- **Preview tab.** The preview is an editor tab beside the code, titled with
  the address. It has back, forward, reload, an address bar for paths on the
  same port, and ↗ to open the page in a real browser tab. Saving a file
  reloads it. Closing the tab doesn't stop the app.
- Agent branches opened read-only in Code have no terminal, so they have no
  ports.

## How it works

- `openPreview { sessionId, port }` on the person's code session returns a
  preview address. The address is a new listener the daemon opens for that
  preview, so the app runs on its own origin, never on Convoy's. A random
  one-time token in the first request sets a cookie for that listener only;
  every other request without it is refused. One person's preview isn't
  reachable by anyone else.
- The daemon forwards each request to the runner as `preview_fetch`, and the
  runner requests `http://127.0.0.1:<port>` on its own computer. That works the
  same for local and SSH runners, with no new ports opened on the runner.
- The forwarder strips Convoy's session and preview cookies before a request
  reaches the app, and drops any cookie the app sets under those names.
- Responses are buffered and capped at 5 MB, and a request times out after 30
  seconds. WebSockets aren't forwarded yet, so hot module reload falls back to
  Code reloading the preview on save.
- A preview stops answering once the person no longer controls the workspace
  (its lease lapses when Code is closed). Its listener closes after an hour
  without requests, or when the daemon stops.
- Preview listeners use the host people reach Convoy by, on their own ports, so
  the daemon must be reachable directly there, as it is on the desktop and on a
  local server. Convoy's page allows frames from that host's ports only.

## Authority

Preview follows the terminal's authority. On a trusted runner the terminal is a
normal shell, so the app listens on the computer's loopback and the runner can
reach it. On a contained runner the terminal has no network, so an app started
there can't be reached, and `openPreview` refuses with "Previews need a runner with full
access". Only the workspace's owner, holding its lease, can open a preview.

## Out of scope

WebSockets, previews of agent workspaces, sharing a preview with someone else,
browsing outside sites inside Convoy (↗ opens them in a real browser tab), and
browser developer tools.
