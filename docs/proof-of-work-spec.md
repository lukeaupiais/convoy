# Proof of work spec

Status: Proposed.

## Purpose

Agents now write changes faster than people can check them. A reviewer gets a
diff and the agent's own word that it works, and has to read every line to
find out. Convoy instead hands the reviewer evidence that the change does what
the ticket asked: for each thing the ticket asked for, what Convoy saw happen.
The reviewer looks at the evidence first and reads closely only the code that
needs it.

The evidence is collected by Convoy, not reported by the agent. An agent says
which evidence proves which ask, but it can only point at things Convoy
recorded itself: commands Convoy ran on its runner and screens Convoy captured
from its own browser. Text an agent types is never shown as evidence.

## Asks

An ask is one thing the ticket asked for, in the ticket's own words. When a
verifying agent starts proof for a change, Convoy fills the asks in this order:

1. Bullet or checkbox lines under a heading named "Acceptance criteria" in the
   ticket description.
2. Otherwise, the checkbox lines (`- [ ]`, `- [x]`) anywhere in the ticket
   description.
3. Otherwise, bullet lines under "Acceptance criteria" in the run's
   `implementation-brief.md`, when the plan step wrote one.
4. Otherwise, the agent writes the asks from the ticket text, and the page
   says the asks were written by the agent.

A change keeps at most 12 asks of up to 300 characters each.

## The tool

`record_proof` is a harness tool for agent workflow steps. It records or
replaces the proof for one ask.

```json
{
  "ask": 1,
  "status": "proven",
  "evidence": [
    { "kind": "screen", "caption": "Back on the same board, filter kept" },
    { "kind": "command", "command": "npm test -- tests/auth/redirect.test.ts" },
    {
      "kind": "table",
      "command": "node scripts/try-links.mjs",
      "columns": ["Link", "Went to"],
      "rows": [
        { "cells": ["//evil.com", "/"], "ok": true },
        { "cells": ["/board?x=1", "/board?x=1"], "ok": true }
      ]
    }
  ],
  "lines": { "path": "src/auth/redirect.ts", "from": 15, "to": 17 },
  "note": "No test covers an encoded link like %2F%2Fevil.com."
}
```

- `ask` (required): the ask's number, from 1. While the asks come from the
  agent (source 4 above), `askText` adds or rewords that ask.
- `status` (required): `proven`, `not_proven` or `failed`. `not_proven` and
  `failed` need a `note` saying why.
- `evidence` (up to 8 items):
  - `screen`: Convoy takes a screenshot of the agent's browser page as it is
    now and keeps it, with the caption. Several screens on one ask show as
    numbered frames in order. It needs an open browser.
  - `command`: a command Convoy ran in this run, by its exact text. Convoy
    shows its latest run, exit code and output. A command that is still
    running, or ran while other work was changing files, is refused.
  - `table`: rows the agent read off a command's output (up to 20 rows of up to
    4 cells), shown as a grid with a tick or cross per row. It must name a
    command Convoy ran, and the page links the table to that command's output.
- `lines` (optional): where in the change this ask is handled. The Files
  changed tab shows the proof beside those lines.
- `note` (optional, up to 600 characters): a gap or limit the reviewer should
  know.

`proven` needs at least one `screen` or `command` item. Convoy refuses the call
otherwise, so an ask is never ticked on the agent's word.

A second form marks files for the reviewer:

```json
{ "files": [{ "path": "src/auth/redirect.ts", "attention": "read_closely", "reason": "decides where people go after sign-in" }] }
```

`attention` is `read_closely`, `skim` or `glance`.

The proof belongs to the run and to the change's current content. When the
workspace changes after an ask was proven, that ask goes back to `not_proven`
with the note "The change was edited after this was proven."

## People

A person reviewing the change can act on an ask that isn't proven:

- **I checked it** marks the ask as checked by that person, with their name
  and the time. It doesn't turn it into proven.
- **Ask for a test** requests changes on the run with the text "Add a test
  that proves: <ask>", so the agent picks it up like any other requested
  change.

## Where it shows

The review page follows a GitHub pull request page.

- The header shows the title, the ticket key, an Open state, and "<agent>
  wants to merge into <base> from <branch>".
- Tabs: Conversation, Files changed (with counts) and the change size.
- **Conversation** shows the agent's description. Under it, each ask with its
  evidence in the open: screens as numbered frames, a table as a grid, command
  output as a terminal block. Asks that aren't proven show a dashed box with
  their note and the two actions above. Below that, the merge box gives the
  checks in one line and the Approve and Request changes buttons. The side
  column shows reviewers, the ticket and which agent and model made the change.
- **Files changed** shows a file tree, a "Viewed" box per file with a count,
  a hint on each file the agent marked, and each ask's proof as a note beside
  the lines it names.

Pages without proof (a run with no `record_proof` call, or a GitHub pull request)
show the same layout without the proof section.

## Clean-copy rerun

An agent's workspace collects leftovers: build output, caches, files it made
and forgot. A test that passes there can fail anywhere else. So when a step
that recorded proof submits success, Convoy itself reruns the proof's commands
in a clean copy of the change before the run moves on.

- The clean copy is a fresh checkout of the workspace's commit plus the
  change: tracked files with the agent's edits and the new files a review
  would show. Ignored files (dependencies, build output, caches) are left out.
- Convoy installs dependencies first with the command the lockfile implies:
  `npm ci`, `pnpm install --frozen-lockfile`, `yarn install --immutable`,
  `uv sync --frozen` or `bundle install`. With no known lockfile it installs
  nothing.
- It reruns each distinct command named by `command` or `table` evidence on a
  proven ask, at most 6, in the order they appear. Each runs through the same
  shell tool, policy and sandbox as the agent's own commands, with the same
  approval rules.
- Results are kept on the proof as `rerun`: when it ran, the change digest it
  ran against, the install command and its exit code, and each command's exit
  code and last 3,000 characters of output. The clean copy is deleted after.
- A rerun never changes an ask's status and never blocks the run. The review
  page shows the result next to each command: "Passed again in a clean copy",
  or "Failed in a clean copy" with its output, and the merge box lists "Clean
  copy" as a check. When the change is edited later the rerun is shown as
  stale, like the proof.

## Second model

An agent checking its own work shares its own blind spots. The Team delivery
workflow gets a **Try to break it** step between Verify and Human review. Its
agent reads the ticket, the diff and the proof, and tries to make each proven
ask fail: odd inputs, edge cases, the paths the proof didn't
cover.

- The step runs with the model set on it in the workflow editor, or the run's
  model when none is set. Setting a different model there makes it a true
  second opinion. The page always names the model that did the trying.
- Scratch scripts it writes go outside the workspace, so trying doesn't change
  the change.
- It reports with a third form of `record_proof`:

  ```json
  {
    "ask": 2,
    "challenge": { "held": true, "tried": "six off-site and odd links" },
    "evidence": [{ "kind": "table", "command": "node scripts/try-links.mjs", "columns": ["Link", "Went to"], "rows": [] }]
  }
  ```

  `held` says whether the ask survived. `tried` (up to 300 characters) says
  what it tried. Evidence follows the same rules as above: only things Convoy
  recorded, and at least one `command` or `screen`.
- Each attempt is kept on the ask under `challenges`, with the model and time.
  When an attempt didn't hold, the ask becomes `failed` with the challenge as
  its note, and the step submits `failed`, which sends the run back to
  Implement with the failure, like a failed Verify.
- On the review page each ask shows "Second model tried: <tried>" with its
  evidence under the agent's proof, marked held or broke.

## Default workflow

The Team delivery workflow's Verify step asks its agent to prove each ask with
`record_proof`, using the app preview in its browser for screens, before it
submits. A project can give the Verify step a different model from the
Implement step, so the proof is a second opinion rather than the author
checking itself.

## Limits and later work

- Screens come from the agent's own browser. Images a command writes inside a
  sealed verification runtime are not captured yet.
- Screens are still frames, not video.
- The clean-copy rerun covers commands, not screens. Screens are only taken in
  the agent's workspace.
- Proof does not stop anyone from approving. It informs the decision.
