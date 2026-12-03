# Work

Owns projects, authoritative tickets, custom boards, optimistic revisions, and
idempotent ticket creation. Boards are configurable views; workflow phase and
ticket column are independent unless an explicit action connects them.

Work commands are registered through the control-plane module command registry.
The control plane may observe a completed Work mutation to coordinate workflow
triggers, but Work never imports or traverses workflow state.

`setBoardPlacement` is the shared mutation seam for operator drag-and-drop,
approval-gated agent moves, and explicit workflow actions. A move on a local
board changes presentation only. A move on a field-backed board also changes its
configured authoritative ticket field; the command result reports that effect.
For an externally owned status, a source with status-write capability and an
unambiguous configured value mapping can accept moves and status edits from
Convoy. Work checks placement constraints before dispatch, persists the outbound
intent, and applies the status and move event only after source confirmation.
Read-only external fields remain protected.

Work also owns ticket origin, external issue links, board creation destinations,
and sync conflict decisions. An injected adapter speaks the external issue API;
Work persists outbound intent before asking it to create an issue. Board
placement alone never publishes a ticket.

Tickets may have typed, directed relations to other tickets in the same project.
The relation kind is supplied by the caller; Work does not interpret it. Existing
support-to-development links are retained for published workflow compatibility.
New ticket creation can use a board's configured work type and first status column.

An import binding assigns one external source to a project and work type.
Its membership is separate from the ticket and board placement, so one ticket
can appear on several boards. Boards filter by work type and, when needed,
binding membership. Each board can create its own work type. Relations are
durable and independent of board placement or status.

Bindings can opt into a polling interval. Work records the last attempt and any
source error; the control plane drains durable import and source-message facts
after each poll. A ticket thread is a source-owned projection. The first read
establishes a baseline, while later messages explicitly normalized as inbound
can start or resume a workflow. Unknown or absent direction never starts work.
An import fact waits until the source thread has loaded successfully.
An incomplete thread is rejected so missing history cannot be mistaken
for a new message. Outbound replies record intent before transmission
and require reconciliation if the result is uncertain. Confirmation matches the
recorded remote message ID and body, requires outbound direction, and checks the
source delivery state. A queued reply is not a delivery receipt.

GitHub connections link pull requests to tickets (`pull-requests.mjs`). A pull
request links when its branch or title holds a ticket ID such as `CVY-16`, or
when someone links it by hand. Sync polls every five minutes and keeps only the
last known state; GitHub stays the record, and reviews are posted to GitHub
through the injected client.

Ticket comments can mention project members as `@[Name](user:<id>)`
(`mentions.mjs`). Each mentioned member other than the author gets one mention
per comment, kept until they mark it done. Snapshots carry only the signed-in
person's open mentions.

Project secrets (`secrets.mjs`) are values agents get as environment variables,
optionally limited to some environments. The injected sealer encrypts each value
with AES-256-GCM, bound to its project, ID and name; the key lives in a 0600
file apart from runtime state. Snapshots and command results carry names only.
Values leave the module only through `forRun`, and changing them needs
`project.manage`.

Sprints work as in Jira Scrum (`sprints.mjs`). A project plans sprints, runs at
most one active sprint, and completes it; completing moves the sprint's
unfinished tickets to a planned sprint or back to the backlog. A ticket with no
`sprintId` is in the backlog. For the roadmap, a ticket can have an epic parent
(a ticket whose work type is `epic`) and start and due dates. These planning
fields travel in `updateTicket` and are checked here before the catalog runs.
