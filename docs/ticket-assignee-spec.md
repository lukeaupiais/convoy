# Person-or-agent assignee spec

Status: Partially implemented. The model, migration, Work commands, project
members in a ticket's detail snapshot and the ticket view picker are built;
board filters, handoff sentences and My work are not.

## Purpose

A ticket has only an `agent` label today, and the picker lists only agents.
Hybrid teams need people on tickets too: who owns the work, who reviews it, and
who asked for it. This spec gives a ticket one assignee that can be a person or
an agent, plus an optional reviewer and a reporter.

## Decision

- **Assignee:** a person or an agent, or nobody. One field, one picker with two
  groups: People (project members) and Agents.
- **Reviewer:** an optional person who reviews the result.
- **Reporter:** the person who created the ticket. It is set once, at creation.
- Assigning never starts work. Running stays an explicit action.
- Every change of assignee or reviewer is a handoff, recorded in the ticket's
  [activity](ticket-activity-spec.md), such as "Luke assigned this to Agility" or
  "Sam assigned this to Luke".

## Model

```ts
type Assignee = { kind: 'user'; id: string } | { kind: 'agent'; name: string } | null;

type Ticket = {
  // …existing fields
  assignee: Assignee;
  reviewerId?: string;
  reporterId?: string;
  /** Compatibility: the agent name when an agent is assigned, otherwise 'Unassigned'. */
  agent: string;
};
```

`agent` stays readable and writable for workflows, automations and board
filters that use it today. Writing `agent` assigns that agent, and
`'Unassigned'` clears the assignee. Reading it returns the assigned agent's name
or `'Unassigned'`.

## Migration

When Work loads state, every ticket without an `assignee` gets one from its
`agent` label: an agent assignee for any value other than `'Unassigned'`, and
nobody otherwise. Existing tickets have no reporter, and that stays empty.
Nothing else changes, and the migration is idempotent.

## Commands

- `updateTicket` accepts `assignee` and `reviewerId` in its patch. A user
  assignee or reviewer must be an active member of the ticket's project. An
  agent assignee is an agent name of up to 80 characters.
- `createTicket` and `createRelatedTicket` set `reporterId` to the acting
  person. The assignee starts from the `agent` label.
- Resending an unchanged `agent` label, as the edit form does, never clears a
  person assignee.

## Reads

A ticket's detail snapshot includes `projectMembers`: each active person who
can write to the ticket's project, with their user ID and display name. The
picker and the timeline use it for names. Board polling never includes it.

## Interface

- **Ticket view:** an Assignee property with the two-group picker, then
  Reviewer. Reporter shows under Details.
- **Board:** the filter gains Assigned to me, People, Agents and Unassigned.
  Cards show the assignee on hover, as today.
- **My work:** a sidebar entry under Inbox listing open tickets assigned to the
  viewer or waiting for their review, grouped by project.
- **Activity:** assignee and reviewer changes read as handoffs ("Luke assigned
  this to Agility", "Luke asked Sam to review").

## Out of scope

- Several assignees on one ticket.
- Per-person notifications. They build on this, separately.
- Starting a run when an agent is assigned.

## Delivery

1. Contract, migration and Work commands, with tests.
2. Project members in snapshots, and the picker in the ticket view.
3. Board filters and handoff sentences in the timeline.
4. My work.
