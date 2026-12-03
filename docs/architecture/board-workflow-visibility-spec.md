# Board rules

Status: implemented in the web app on the existing automations model.

## Model

A board's rules are the project's automation rules (`automations` in the
snapshot) that start a workflow and either name this board or apply to the whole
project. A column's rules are the ones whose `when.columnId` is that column. The
web app reads them directly; there is no separate board projection.

Rules are saved and deleted with the same `saveAutomation` and
`deleteAutomation` commands as the Automations page, so the daemon validates
events, conditions, board and column bindings and workflow versions as before.

## Presentation

The board's lightning button, and a column's when it has rules, opens a list of
rules written as sentences: "When a ticket enters **In progress**, start **Team
delivery**". Each has an on/off switch; Edit and Delete show on hover. Add rule
writes a rule in place as one sentence of dropdowns: the event (a ticket enters
a column, is created or is updated), optional "if" conditions on type or status,
and the workflow to start. The sentence is the rule's name.

Schedules, other events, input bindings and run limits stay on the Automations
page. What a workflow does to cards is read from its own steps in the editor.

Escape closes the list and returns focus; dropdowns and confirmations inside it
don't close it.

## Acceptance

Verify board, project and column scope; on/off; adding, editing and deleting a
rule; and that field updates emit before/after entry facts and unchanged fields
do not retrigger. See the automation specification for execution.
