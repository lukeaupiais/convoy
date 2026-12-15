# Request input spec

Status: Proposed. Replaces the `ask_user` and `browser_hand_over` agent tools.

## Purpose

An agent often reaches a point only a person can get past: a question its
instructions don't answer, a choice that is theirs to make, or a step a person
must do themselves, such as a human check in a web page. Today the agent either
asks one free-text question, hands the browser over with a special tool, or
gives up and leaves a note on the ticket. A note ends the run, so nothing is
left to answer, and a wait counts toward the step's time limit, so it times out.

Convoy gives agents one generic way to ask a person for input. What the agent
sends is a small form. Convoy renders that form wherever the run is shown, and
the run waits until someone answers it.

## The tool

`request_input` is a harness tool every agent has.

```json
{
  "message": "The form has two required questions your approved answers don't cover.",
  "fields": [
    {
      "id": "degree",
      "label": "Have you completed your Bachelor's degree?",
      "type": "choice",
      "required": true,
      "options": [
        { "value": "yes", "label": "Yes" },
        { "value": "no", "label": "No" }
      ]
    },
    { "id": "city", "label": "City for the Location field", "type": "text", "required": true }
  ],
  "outcomes": [
    { "id": "skip", "label": "Skip this role" },
    { "id": "send", "label": "Send" }
  ],
  "show": "browser"
}
```

- `message` (required, up to 4,000 characters): what the agent needs and why,
  in plain words.
- `fields` (optional, up to 10): the same field schema as a workflow human
  step's form (`text`, `number`, `boolean`, `choice`, `date`, with `required`,
  `options`, length and number bounds). Field IDs are unique.
- `outcomes` (optional, 1 to 4): the buttons. The last one is the primary
  button. Without outcomes there is one, `{ "id": "send", "label": "Send" }`.
- `show` (optional): something the person works in while the agent waits.
  `browser` gives the person control of the agent's browser and gives it back
  to the agent once they answer. It needs an open browser.

When `fields` and `show` are both left out, Convoy adds one required text field
`answer`, so a plain question gets a plain answer.

The agent gets back:

```json
{ "outcome": "send", "values": { "degree": "no", "city": "São Paulo" } }
```

Required fields must be filled for the primary outcome. Other outcomes, such as
Skip, may be chosen with fields left empty.

## Waiting

- The session status is `waiting_question` and `pendingQuestion` holds the
  request with its ID. Run state words show it as **Needs you**.
- The step's time limit (`executionTimeoutSeconds`) stops while the run waits
  for a person, and starts again once they answer.
- A request is never treated as approval. Approvals keep their own gate.
- A wait survives a daemon restart. `pendingQuestion` records the tool call it
  answers, so after a restart the run still shows **Needs you** and nothing
  runs until someone answers. The answer becomes that call's result and the
  run carries on from there: a chat continues its turn, and a workflow step
  continues in the same agent session without its step prompt being sent
  again. With `show: browser` the result adds a `note` that the browser was
  closed by the restart.
- Stopping, pausing or cancelling a run whose wait outlived a restart withdraws
  the question; its tool call gets an error result.

## Answering

`answerQuestion` takes `questionId`, `outcome` and `values`. Convoy checks the
outcome and the values against the request, records a `question_answered`
event, and hands the result to the agent.

## Where it shows

One form renderer, shared with workflow human steps, shows the request in:

- the ticket's **Workflow** tab, as the current step's pane;
- the run page;
- the Inbox preview, under **Needs you**;
- the agent chat.

The ticket's Overview stays a plain ticket. Its Workflow field says
**Needs you** and opens the Workflow tab.
