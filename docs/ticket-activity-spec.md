# Ticket activity and comments spec

Status: Implemented. Work records comments and every entry kind, including run entries the
control plane observes as state is saved. The ticket view shows the timeline
and comment box.

## Purpose

A ticket should tell its own story: who changed what, what the agent did, and
what people said about it. Today a ticket shows only its current fields, a run
row and, for linked tickets, the external source's thread. Hybrid teams need one
timeline where agent and human events sit together, and a way for people to
comment in Convoy itself.

## Decision

Work owns an append-only **activity log** for each ticket. A **comment** is one
kind of activity entry, written by a person. Other entries record changes that
Work or the control plane already makes. The ticket view shows the log as one
timeline that ends in a comment box.

External source threads stay a source-owned projection, as in the [ticket sync
bindings spec](ticket-sync-bindings-spec.md). The timeline interleaves their
messages by time, but they are not copied into the activity log.

## Domain language

**Activity entry**: an immutable record of one thing that happened to a ticket.
It has an ID, the ticket ID, a per-ticket sequence number, a time, an actor and
a kind with its data.

**Actor**: the person (user ID) or agent (agent name) that caused the entry, or
`system` for automations.

**Comment**: an activity entry of kind `comment`, with a Markdown body. Only its
author can edit or delete it. An edit keeps the entry and records `editedAt`. A
delete leaves a tombstone ("Comment deleted"), so the sequence never has gaps.

## Entry kinds

| Kind              | Written by                            | Data                                                                                    |
| ----------------- | ------------------------------------- | --------------------------------------------------------------------------------------- |
| `created`         | Work                                  | origin                                                                                  |
| `comment`         | Work, from `addTicketComment`         | body, editedAt?, deleted?                                                               |
| `fieldChanged`    | Work                                  | field, from, to (title and description record only that they changed)                   |
| `moved`           | Work, from `setBoardPlacement`        | board, from column, to column                                                           |
| `relationChanged` | Work                                  | related ticket, kind, linked or unlinked                                                |
| `run`             | control plane, through a Work command | workflow name, state (started, waiting for review, finished, failed, cancelled), run ID |

`run` entries follow the plain-language states of the ticket view's run row.
Work stays unaware of workflows: the control plane hands it the run facts
through the Work module's activity interface, the same way it observes
completed Work mutations today.

## Commands

- `addTicketComment({ ticketId, body, requestId })`. It is idempotent by
  `requestId` and returns the entry. The body is 1 to 20,000 characters of
  Markdown.
- `editTicketComment({ entryId, body })` and
  `deleteTicketComment({ entryId })`. Only the author can use them.
- Run entries are not a public command. The control plane records them through
  the Work module's activity interface.

Reading or commenting needs the same project access as reading or editing the
ticket.

## Reads

The ticket detail snapshot (`/api/runtime/<ticket>`) returns the ticket's
latest 200 entries, oldest first. `readTicketActivity({ ticketId,
beforeSequence })` returns up to 200 entries before a sequence, and the ticket
view offers it as "Show older activity". The
board overview never includes activity, so polling cost is unchanged.

## Storage

Activity is a new keyed collection, `ticketActivity`, in the Work module. It is
persisted like other collections ([persistence](architecture/persistence.md)).
Existing tickets start with an empty log. No entries are back-filled, and the
first entry after the upgrade is whatever happens next.

## Interface

- The ticket view's main column shows the description, then the timeline
  (Comments by default; All and History beside it), with a comment box ("Add a
  comment…", Ctrl or ⌘+Enter to send) kept at its foot.
- Each entry is one line with the actor, a plain sentence and a relative time,
  such as "Luke moved this from Ready to In progress · 2h". Comments render
  their Markdown body.
- The run row stays at the top while a run waits on a person. Its history also
  appears in the timeline.
- Linked tickets keep their source thread and reply box until source replies
  can be posted from the same comment box (out of scope here).

## Out of scope

- Mentions and per-person notifications.
- Reactions and threaded replies.
- Agents posting comments. Agents report through runs and chat.
- Back-filling history from existing audit records.

## Delivery

1. Contract and Work module: the collection, commands, `created`, `comment`,
   `fieldChanged`, `moved` and `relationChanged` entries, and tests.
2. Control plane: `run` entries from workflow state changes, and tests.
3. Ticket view: the timeline and comment box.
