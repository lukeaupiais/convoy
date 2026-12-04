# Board integrations: product and behavior spec

Project routing and status-to-board projection are specified in the [ticket
sync bindings spec](ticket-sync-bindings-spec.md).

Status: Linear first slice implemented; remaining platforms and background sync
are future work. This document states the intended complete behavior.

## Connecting a board

A project administrator connects Linear, ClickUp or GitHub Issues under the
project's **Settings › Connected boards**: pick the app, name a credential
environment variable (`CONVOY_LINEAR_TOKEN_*`, `CONVOY_CLICKUP_TOKEN_*` or
`CONVOY_GITHUB_TOKEN_*`), and choose where tickets come from. Set that variable
in the daemon environment first: the picker uses it to walk the account the way
its own sidebar does (ClickUp Workspace › Space › Folder › List, or Linear Team ›
Project), and any level can be chosen. A ClickUp Space or Folder also names the
List new tickets go to. Convoy stores the variable name, never the key. Custom
HTTP sources stay on the workspace **Integrations** page.

Each connected board has three tables, filled by name on the first sync and
kept afterwards:

- **Statuses → columns**, and which status a move made in Convoy sets.
- **Types → work types**: ClickUp task types (Task, Milestone and the
  workspace's own) or Linear labels map to the project's work types (Settings ›
  Work types). Unmapped ones use the import's default type.
- **Containers → levels**: a Linear Project becomes an Epic its issues sit under
  (unless the board reads that one project); a ClickUp List or Folder can too.

Linear issues come with their state, labels, project and parent. Status is
two-way: a matched issue follows its Linear state, and moving its card sets the
matched state in Linear. A column with no matched state refuses the move.
Sub-issues keep their parent, at any depth. Tickets whose status has no column
on a board wait in a **Needs mapping** row above the columns. A board fed by
several sources has a **Source** filter.

A ClickUp connection reads a Space, Folder or List with a `CONVOY_CLICKUP_TOKEN_*`
variable holding a ClickUp API token. It imports the tasks with sub-tasks at every
level and closed tasks included, matches the statuses of every list in scope to board columns
the same way, and sets the matched ClickUp status when a card moves. Creating
and content edits use the task's Markdown description.

A GitHub Issues connection names one `owner/name` repository and a
`CONVOY_GITHUB_TOKEN_*` variable, the same kind the pull request source uses, so
one token serves both. It imports open and closed issues (never pull requests)
with sub-issues under their parent. Open covers every column before the last:
moving an open issue between those columns leaves GitHub alone, Done closes it
as completed, and a reopen on GitHub moves the card back to the column Open
matches. A column that already targets the issue's GitHub state keeps the card
on sync.

A GitHub Issues connection can also name a Projects board (`projectNumber`, from
the project's URL, owned by the repository's owner; the token needs project
access). Its Status options are then the statuses matched to columns, one to
one as with Linear: moving a card sets the item's Status, adding the issue to
the project if needed, and closes or reopens the issue when the Status means
done or not. Issues outside the project keep their Convoy status. Conflicting
remote edits are shown on the ticket for explicit resolution. A remote creation
with an uncertain outcome must be reconciled before another attempt. Webhooks,
other fields, OAuth, and Azure DevOps/Asana adapters
are not implemented yet.

An import binding selects a connection, destination project, and work type.
Its cursor is saved after each imported page and a completed scan updates its
membership set. Boards select tickets by project, work type, and optionally an
import binding. Several boards can show the same ticket. A source can be bound
to one project; use separate connections for distinct remote source scopes.
Creating a board or adding a ticket to a board does not create an import binding.

## Goal

Let people work with Convoy tickets and tickets from Azure DevOps, Asana,
Linear, or a custom project management platform on the same board. Make each
ticket's external relationship visible without making board membership an
instruction to publish it externally.

## Domain rules

- A Ticket remains the authoritative Convoy work item. A Board is a view of
  tickets, and one ticket may appear on multiple boards. Moving or showing a
  ticket on a board does not create an external item.
- A ticket's **origin** records how it first entered Convoy. An **external
  link** records an association with a particular external item. These are
  different facts: a ticket created in Convoy and later published to Linear
  retains its origin and gains a Linear link.
- An external link identifies a configured connection and remote item, not
  merely a provider name. Two Linear workspaces, for example, are distinct
  destinations. The link retains the remote ID and URL even if the board changes.
- A board's default destination controls creation through that board only. It
  does not change existing tickets, their links, or creation through other
  surfaces. A ticket linked to one source never switches source because it
  appears on another board.
- Remote creation requires an explicit choice by the user or an enabled board
  rule. The default for a board without such a rule is **Convoy only**.
- Provider credentials and sync authority belong to a governed connection.
  Board access alone does not grant permission to publish to that connection.

## Board experience

### Cards

- Show a compact provider label, such as **Linear ↗**, on a card with an
  external link. Opening it goes to the external item. For multiple links, show
  the primary link and a compact indication of the others.
- Show no source badge on a local-only ticket.
- Show an attention indicator only when sync needs action. A healthy link
  should not add recurring status text to every card.
- Board columns, filters, and placement continue to mean what they mean today.
  A column move affects an external field only when a configured field mapping
  explicitly says so. Local board placement alone is not a remote update.

### Creating a ticket

- **New ticket** opens the normal ticket form. Near Save, show **Create in:**
  with the resolved destination: **Convoy only** or a named connection such as
  **Linear · Product team**.
- Offer only destinations available to this board and authorized for this user.
  If there is one choice, keep the selector compact; do not add an extra step.
- The board default preselects the destination. The user can override it for
  that ticket when permitted. The primary action names the effect: **Create
  ticket** for Convoy only, or **Create in Linear** for remote creation.
- If remote creation fails, show the real outcome on the ticket or form. Never
  claim the remote item exists until its identity has been read back. An
  uncertain result must be reconciled before a retry can create another item.

### Board settings

An **Integrations** section shows connected sources used by the board and one
simple rule: **New tickets on this board:**

1. **Convoy only** (default).
2. **Ask each time** (the destination is required in the creation form).
3. **Create in [connection]** (preselected, with an override when permitted).

The section provides **Configure sync** for import scope, field mapping, and
direction. Those controls stay out of the main board view. If a selected
connection is revoked or unavailable, creation falls back to an explicit
choice or blocks with a clear explanation; it must not silently publish
somewhere else.

### Ticket detail

- Show the linked platform, remote key, and outbound link near the title, for
  example **Linear · LIN-123 ↗**.
- A local-only ticket may offer **Publish to…** to create a remote item and add
  a link. The action previews the destination and fields that will be sent.
- A sync error or conflict offers **Review sync issue**. Show the affected
  fields, each side's value, and the action needed to resolve it. Avoid a
  generic success state that hides a pending or failed sync.
- Disconnecting a link requires a separate, explicit action. Deleting a board
  or removing a ticket from it does not delete either ticket or remote item.

## Sync behavior

- Import is scoped by a persistent ticket sync binding that selects a remote
  project, team, queue, or query and routes it to exactly one Convoy project.
  Repeated import of the same remote item updates the existing linked ticket;
  it does not create duplicates. Import never changes an existing ticket's
  origin merely because it was seen again.
- Publishing a local ticket creates one remote item and records its identity.
  Retrying the same request cannot create a second item. The system tracks
  pending, confirmed, failed, and outcome-unknown effects durably.
- Field mappings specify which fields transfer and who owns each field. A
  remote-owned field is not silently overwritten by a local edit, and a
  Convoy-owned field is not silently overwritten by an incoming event. A
  conflict is visible and resolvable at the ticket.
- Sync is based on ticket fields and external links, rather than board
  placement. A field-backed board move can produce a mapped ticket-field
  change; a local board move does not.
- Sync records the last confirmed remote version or equivalent cursor and
  enough history to explain the most recent attempted change. Duplicate and
  out-of-order external events must be safe to process.
- Removing an integration or losing authorization does not erase Convoy
  tickets or links. It stops future sync and shows the connection state.

## Scope and decisions to refine

The first release should support one external link per ticket, one configured
connection as a board's creation default, import, explicit publish, mapped
updates, and visible sync repair. The model should leave room for multiple
links later without making them a requirement for the first release.

Before implementation, decide:

1. Which platform is first, and which remote fields and object types are in
   scope for it?
2. May users override a board's configured destination, or can an
   administrator lock it?
3. Which fields are Convoy-owned, remote-owned, or explicitly two-way? How are
   conflicts resolved for each?
4. Does **Create in [connection]** create the Convoy ticket immediately while
   remote creation completes, or wait for confirmed remote creation?
5. What should happen when a remote item is deleted or moved outside the
   configured import scope?
6. Which organization or project roles may configure connections, imports,
   mappings, defaults, and manual publishing?

## Acceptance scenarios

1. A board contains imported Linear tickets. A user creates a ticket with
   **Convoy only** selected. It appears on the board with no Linear link, and
   no Linear item is created.
2. The board default is **Create in Linear**. The creation form names that
   destination; after confirmed creation, the ticket displays the remote key
   and link. A repeated request yields the same linked ticket and remote item.
3. A ticket appears on two boards. Changing either board's creation default
   leaves the ticket's origin and external links unchanged.
4. A user moves a ticket on a local board. No external update is sent. A move
   on a field-backed board sends an update only when that ticket field is mapped
   for outgoing sync.
5. Remote creation times out after submission. The UI shows an uncertain
   outcome; retry waits for reconciliation and cannot produce a duplicate.
6. A conflicting remote edit appears on the ticket with both values and a
   resolution action. The board remains usable while that ticket needs review.
7. A connection is revoked. Existing tickets and links remain visible; new
   publishing through it is unavailable and the reason is clear.

## Ownership and integration boundary

Work owns tickets, boards, external link facts, and ticket-level decisions.
The control plane coordinates durable sync work and permissions. Provider
adapters translate the normalized operations to Azure DevOps, Asana, Linear,
or a custom platform. HTTP and web presentation do not decide sync policy.
Shared contracts carry data shapes only. External effects need durable
idempotency and reconciliation consistent with Convoy's existing handling of
uncertain mutations.
