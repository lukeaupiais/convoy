# Web interface actions

Every action the web interface offers, grouped by screen, with where it lives.

Use this list when changing the interface. A change that moves, hides or removes
a control updates this file in the same pull request, so no capability
disappears without a decision. Reviewers check that every action still has a
place.

Where an action lives:

- **Visible**: shown whenever the screen is open.
- **Menu**: inside a "⋯" or dropdown menu.
- **Dialog** or **panel**: inside a dialog, popover or settings panel.
- **Collapsed**: inside a disclosure that starts closed.
- **When …**: shown only in the stated state.

Escape closes the topmost dialog, menu or popover, and Tab stays inside an open
dialog. These keyboard rules apply everywhere and aren't repeated below.

## Shell

### Sidebar

- Convoy home (logo): visible.
- Search: visible (an icon when the sidebar is collapsed). Typing lists matching
  tickets (by title or CVY number), chats and wiki pages of the current
  project; arrow keys move, Enter or a click opens one, Escape clears.
- Inbox (with a count), My work, Chat and Wiki: visible. My work lists open
  tickets assigned to you or waiting for your review, by project; each opens
  its ticket.
- The Inbox lists what needs a person, filtered by Reviews (anything waiting on
  you) or Failed; each row opens its conversation, ticket or workflow run. A
  waiting tool call is answered in place (Allow, Deny) and a decision step too
  (Approve; Request changes opens the run). A failed step offers Retry, which
  runs it again, unless the earlier attempt may still be running; other rows
  offer Review changes, Answer, Open or Inspect.
- Projects: every project, expandable; the current one starts open. Each open
  project shows Board and Workflows, which switch to that project.
- Open a pinned ticket; Unpin: when tickets are pinned.
- Settings: visible; opens Project settings. Every settings page shows tabs for
  Project, Agents, Integrations, Providers and Environments.
- Collapse or expand the sidebar: visible on desktop.
- Open and close navigation, or tap the backdrop to close: on narrow screens.

### Top bar

- New ticket: on the board.
- New chat: on Chat.
- Choose project (search, pick, New project, Project settings): menu, on the
  board.
- Active context (project, accept an invitation, invite people, create a team):
  menu, on pages other than the board. Inviting and creating teams need the
  matching permission.

### Connection and errors

- Reconnect; Troubleshooting: when the connection is lost.
- Retry placement: when a ticket was created but couldn't be placed in its
  column.
- Pages have shareable links, and browser back and forward move between them.

## Board

### Header and toolbar

- Choose board (search, pick, New board): menu.
- Configure board: visible.
- Rules (ϟ): visible. Lists the rules that start workflows on this board as
  sentences ("When a ticket enters In progress, start Team delivery"), each with
  an on/off switch; Edit and Delete show on hover. Add rule writes a new rule in
  place as one sentence of dropdowns: When (a ticket enters a column, is
  created or is updated), optional "if" conditions on type or status, and the
  workflow to start. The Automations page in Workflows still holds schedules,
  other events and run limits.
- Board, List and Runs tabs: visible. List groups tickets by column, with Done
  collapsed, and moves a ticket with its status picker. Runs lists the project's
  workflow runs with the ones that need you at the top; a ticket's run opens the
  ticket and any other run opens in Workflows.
- Filter by assignee (Everyone, Assigned to me, People, Agents, Unassigned):
  visible.
- Filter tickets: visible.
- Sync from an import source: when the board is filtered to one enabled import.

### Columns and cards

- Open a ticket (click the card): visible.
- Card: the title and at most one signal (such as Needs your review); the ID,
  configured fields and assignee show on hover.
- Drag a card to another column: visible, unless the ticket's source owns the
  field.
- Open the ticket in its external source: when the ticket is linked.
- Add a ticket to a column (+): on hover, for boards that create Convoy tickets.
- Expand or collapse Done: the last column named Done, Complete, Completed,
  Closed or Shipped starts collapsed; cards can still be dropped on it.
- Rules for a column (ϟ): on hover when the column has rules, otherwise Rules in
  the column menu. A new rule there starts when a ticket enters that column.

### List view

- Open a ticket; open it in its external source.
- Move a ticket with the column select: visible, unless the source owns the
  field.

### Board settings (panel)

- Board name, density, swimlanes and their fields. Every board groups by status.
- Show imported tickets from, Create new tickets in, connections to include,
  Preview, Manage connections.
- Filters: ticket source, work type, search, status, labels, agents, priorities.
- New ticket work type.
- Columns: name, colour, field value, Max tickets, move left or right, delete, Add
  column.
- Card fields: title, priority, agent, custom fields (add, remove).
- Templates: choose, Save as template, Delete template.
- Delete board; Save board.

### New ticket (dialog)

- Project, Title, Description, Agent, Label.
- Create in a connection: when opened from a column on a board with
  connections.
- Create ticket.

## Ticket

The ticket opens as a dialog over the board, from a card, a pin or an Inbox
item.

### Header and menu

- Ticket options (⋯); Close ticket: visible.
- Copy link (the ticket's address): the link button beside the menu.
- Pin to sidebar or Unpin: menu.
- Open chat, or one entry per linked conversation: menu.
- Execution details: menu.
- Pause workflow; Cancel workflow: menu, while a workflow runs.
- Open recovery details: menu, when the run needs recovery.
- Terminal, then Copy the attach command: menu, when an execution session
  exists.

### Details

- Edit the title: click it; Enter saves, Escape cancels, leaving it saves.
- Under the title: Sub-task (opens the new sub-task line), Link ticket (opens
  the related ticket editor in the sidebar) and Attach (picks files).
- Edit the description: click it or its pencil (on hover); Write or Preview;
  Save (or Ctrl/⌘+Enter), Cancel (or Escape).
- Add description: when the description is empty.
- Activity: oldest first, with All, Comments (the default) and History; Show
  older activity (after 200 entries); Edit or Delete your own comment (on
  hover).
- Add a comment: the box stays at the foot of the ticket while it scrolls
  (Comment, or Ctrl/⌘+Enter).
- Title and description are read only when the external source owns them or
  sync failed.
- Show more or Show less: when the description is long.
- Overview and Workflow tabs: when the ticket has a workflow run.
- Workflow field in the properties: the run's state in one word and the
  workflow's name; opens the Workflow tab.
- Workflow tab, laid out like a CI run: the workflow's name, when it started
  and where it runs; Review changes when the agent has a workspace; Stop while
  it's active. Steps down the left show done, running, waiting for you, failed
  or not started, with their durations; choose one to read its log (prompt,
  agent replies, tools, approvals, checks and failures). The current step also
  shows what it needs from you above its log.
- Open an attachment, then Download: when files are attached.

### Conversation with the external source

- Choose the connection: when there's more than one.
- Refresh messages: when the source supports reading.
- Write a reply, Send reply, Cancel: when the source supports replies.
- Confirm which message was posted, or that none was: when a reply's outcome is
  uncertain.

### Sidebar

- Status: a button in the board column's colour at the top; pick a column to
  move the card. Read-only when another system owns it.
- Hand to agent: beside Status, while no agent holds the ticket. Opens the
  agent options at the project's defaults, or the setup checklist when the
  project isn't ready for agents.
- Details (folds): Assignee (with Assign to me), Reviewer, Priority, Label,
  Sprint (when the project has sprints) and Due date, each changed in place.
  Empty values read None.
- Development (folds): Workflow (the run's state, or Not started) and Pull
  request (the first linked one; jumps to the pull requests list).
- More fields (folded): Type, Parent, Start date, Reporter (read-only) and
  custom fields; Edit fields opens edit mode for custom fields, files and agent
  settings.
- Footer: when the ticket was created and by whom, and when it last changed.
- Assignee: changed in place, to a project member, an agent or nobody.
  Assigning an agent moves the ticket to In progress and starts the project's
  default workflow on the project's runner; it's fixed while a run holds the
  ticket. When the project isn't ready for agents, assigning one opens a setup
  checklist instead: Connect a model (link to Providers), Choose where agents
  run (Use the first runner, or a link to add one) and Pick a workflow (link to
  Workflows), each ticked off as it's done; Assign and start once all are.
  Assign an agent with options (last in the picker) opens a dialog:
  Agent, Workflow, Model and Runs on, each starting at the project default;
  More options holds permissions, tools and skills, and continuing an earlier
  chat; Assign and start.
- Related tickets: shown when there are any; open one; Add (link an existing
  ticket, or create and link a new one); Unlink (collapsed per row).
- Open in the external source: when linked (collapsed).
- Link the created issue, or confirm none was created: when publishing needs
  review.
- Compare content; Use Convoy values or Use the source's values: when sync
  failed.
- Publish to a connection: when the ticket isn't linked yet.

### Edit mode

- Add and remove files.
- Custom fields (collapsed): edit, add, remove.
- Execution environment (collapsed): permissions and where agents run, each with
  its own save.
- Cancel; Save.

### Workflow run

- Answer a question; Allow once, Always allow or Deny a tool: when the agent is
  waiting.
- Approve, Request changes (with feedback), Review action: when the run waits
  for approval.
- Fill in and save a human task response, then choose an outcome and decide:
  when a person must respond.
- Continue workflow; Rework activity: when the run waits to continue.
- Open recovery; Back to workflow: when the run is blocked.
- Open captured files or references, then browse, preview and download them:
  when the run produced them.
- Show full summary; Analysis, Additional output (collapsed).
- Open the workflow run, child runs and results.

### Execution details

- Back to the ticket.
- Continue workflow: when the run is paused, interrupted, failed or waiting for
  submission.
- Open in another window: shown when another window holds the run; actions
  here wait for it. Any action takes control of the run on its own.
- Stop run: while the run is running or waiting.
- Answer a question: when the agent asks one outside a workflow.
- Sort out an uncertain outcome (confirm the earlier work stopped, say whether
  a workflow step happened), Retry an automation, Open ticket messages: when
  recovery is needed.
- Tools and skills: choose a capability profile, Apply profile, refresh
  workspace guidance (collapsed).
- Workspace, workflow and instructions (collapsed): session runner, session
  workflow, working directory, Apply configuration; read the effective
  instructions and workflow steps.
- Review changes and verification evidence, Refresh diff (collapsed).
- Reset environment (check environment): when it can be reset.
- Run this ticket or Run again (collapsed when a run exists): profile, workflow,
  session, environment, model, then Run ticket, Retry the same request or
  Change launch settings.

## Chat

### Conversation list

- Search chats; open a conversation: visible on wide screens, a select on narrow
  ones.
- New chat: in the top bar, or in the empty state. The dialog asks for the
  project and workspace.

### Header

- Chat menu (⋯): Settings; open a related ticket.
- Review changes: when the session has a workspace with changes and the agent
  isn't running.
- Stop: while the agent runs.

### Messages

- Copy a message: on hover or focus.
- Copy code: on code blocks.
- Open links, linked tickets, delegated conversations and attachments.
- Latest activity: when new messages arrive while scrolled up.
- Show all: when filtered to one agent session.

### Composer

- Message; Enter sends and Shift+Enter adds a line.
- Send message, or Queue message while the agent runs.
- Steer now: while the agent runs.
- Chat model: visible, locked while the agent runs.
- Model usage: when usage data exists.
- Attach files or images, a workspace file, by drag and drop or by pasting; remove
  an attachment.
- Remove a queued message: when messages are queued.
- Resume, after confirming the interrupted operation was inspected: when the
  agent stopped.
- Connect a provider: when none is connected.
- Review workflow or Hide workflow: when messaging waits on a workflow. Opens the
  same workflow run actions as the ticket.

### Tool activity and approvals

- Expand completed tools; expand a tool card; Raw details.
- Stop a running command.
- Read retained output, page through it.
- Allow once, Always allow, Deny: when a tool waits for approval.
- Answer the agent's question: when it asks one.

### Change review (dialog)

- Refresh; Close.

### Chat settings (dialog)

- Session runner, session workflow, working directory; Apply.
- Confirm the earlier work stopped; confirm what a workflow step did; Retry
  automations: when recovery is needed.
- Advanced (collapsed): session capabilities, effective instructions, workflow
  steps, review changes and verification evidence, Test model access, inspect an
  agent session, diagnostics.

### Live sessions

The page has no sidebar entry. It opens from its link (`#/sessions`).

- Filter by project; History or Current work; open a session.
- Open the ticket or run behind a failed start or an uncertain outcome.

## Workflows

### List and workflow

- New workflow: a list of templates (Team delivery, Small change, Bug fix); one
  click creates it, ready to run, with test steps set to `npm test`. Start blank
  is a link below the list.
- Open a workflow: on the list.
- Run workflow: on a published workflow. The start form asks for the project,
  workflow and run inputs.
- Workflow actions (⋯): Edit workflow, Automations.
- Back to workflows.

### Editor

- Select a workflow or draft.
- Stages or Graph view.
- Apply changes (publish): when a saved draft is pending. Drafts save
  automatically.
- Workflow options (⋯): Settings; Copy to this project (organisation workflows);
  Reorder (stages); Layout and Fit graph (graph).
- Settings panel: name, check environment, capability profile, run input
  schema, result schemas (collapsed), entry step, revisions, use as default.
- Stages: select a stage, add a step after it or the first step, reorder by drag
  or move up and down.
- Graph: add a node from the palette, zoom, fit, pan, move nodes, select nodes
  and routes, connect an outcome to a node, pick a node from a list on narrow
  screens.
- Step settings: title, instructions, advance mode, required document, connect
  an outcome, Delete step. Each step type adds its own settings (agent, check,
  approval, action, branch, wait for event, child, parallel and map workflows).
- Route settings: from, to, outcome; Delete route.

### Automations

- New automation; New schedule.
- Open an automation to edit it: name, project, trigger event and scope,
  conditions, workflow and inputs, concurrency, Enabled; Save or Cancel.
  Delete automation, after a confirmation.
- Schedule form: name, project, workflow and inputs, interval or calendar
  timing (in minutes), missed runs; Save schedule or Cancel.
- Each schedule row: Edit (keeps its workflow input unless the workflow
  changes), Turn on or off. Edit schedule also has Delete schedule, after a
  confirmation.

### Runs

- Open a run or its chat.
- Continue: when the run allows it.
- Cancel run: while the run isn't finished.
- Approve or Request changes: when a run waits on a person.
- View or Refresh the result: when the run completed with a result.
- Diagnostics, Activity history, Decision history (collapsed); child runs.

## Wiki

### Navigation

- Search the wiki, with scope; open results; More results; Close search.
- New page: when the collection is active.
- Choose a collection; Overview; open a page.
- Manage (collapsed): Show drafts, Show archived, New collection, Collection
  settings.
- New collection: in the overview when the project has no collections yet.

### Page

- Edit.
- Page actions (⋯): Copy link, read an older revision, Archive page.
- Read the latest version: when viewing an older one.
- On this page, Related pages, Referenced by, Details.
- Return to overview: when a page fails to open.

### Editor

- Title; Write or Preview; insert a page link (collapsed); page details:
  aliases, language, applies to (collapsed).
- Cancel (asks before discarding), Save draft, Publish; Restore page when
  archived.

### Collection settings

- Name, introduction, starting pages and their order.
- Save collection; Archive or Restore collection (collapsed).

## Settings

### Project settings

- Choose the project from the top bar; create a project; import tickets saved in this browser
  (when there are any).
- Name, description, check environment; Save project.
- Add a check environment (collapsed).
- Agent profile for new sessions; What agents can do (permissions) and Where
  agents run, each with its own save.
- Instructions: New instruction, open one, Shared instructions; the editor sets name,
  scope, target and content, imports a file and publishes a version.
- Work types: rename, recolour, change the icon, mark top level, reorder, add;
  remove a type no ticket uses; Save work types or Discard changes.
- Connected boards: Connect a board (ClickUp, Linear or GitHub Issues; token
  variable; a container picker; for a ClickUp Space or Folder, the list new
  tickets go to); per board Sync now, Pause or Resume, Mapping (status, type and
  level tables; Save mapping), and Map now when a status needs a column.

### Agents

- Profiles and Skills tabs.
- Profiles: find, New profile, open; per profile (⋯) Export and revision
  history; remove saved approval rules.
- Profile editor: name; tools, extensions, skills and skill sources (each
  collapsed); Advanced: ID, load the workspace AGENTS.md, knowledge
  collections; Save profile or Cancel.
- Skills: find, filter by scope and runner, New skill, more actions (⋯) to
  import files or a folder and refresh; open a skill or bundle.
- Skill editor: destination, files (add, remove, edit, download), reload or
  compare changed sources, export a bundle, copy to a folder, confirm review,
  Save skill or Cancel; inspect and reconcile an uncertain save.

### Integrations

- Connections and Plugins & MCP tabs.
- Per connection: enable; sync interval, Sync, pause or enable import; bind an
  import; edit (⋯): Test, Disable, name and settings, Save, Delete.
- Add a custom ticket source (collapsed). Linear, ClickUp and GitHub boards
  connect per project under Settings › Connected boards.
- Register an extension after reviewing its manifest; read a registered
  manifest.

### Providers

Administrators only, except the personal subscription.

- Per connection: Test connection, rotate the credential, revoke the credential or the
  connection.
- Add a connection; create a route (after a connection test finds models).
- Personal subscription (collapsed): Sign in, Disconnect.

### Environments

- Add a runner over SSH; add and edit environments; register and edit
  runners, Refresh health; create and edit runner pools (each collapsed).
- Maximum parallel executions; Save capacity.
- Skill directories: register a directory; trust, read and edit access;
  unregister; copy a snapshot to a runner; inspect and reconcile an uncertain
  copy.
