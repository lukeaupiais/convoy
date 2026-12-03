# Control plane

The control plane coordinates use cases over injected ports. `runtime.mjs` is a
thin command/snapshot façade. `agent-execution.mjs` owns one provider/tool turn;
`agent-turns.mjs` owns durable human gates and context compaction;
`workflow-effects.mjs` owns fail-closed workflow effects. This layer must not
import HTTP, bootstrap, or infrastructure adapters directly.

Coordinates use cases that cross domain modules: starting an agent turn,
dispatching a workflow node, assigning a runner, and projecting a client snapshot.
It is the transaction/orchestration layer, not a home for every rule.

- `runtime.mjs` exposes the command, snapshot, stream, and shutdown façade.
- `module-command-registry.mjs` assigns a runtime command to exactly one domain
  module at composition time; duplicate ownership fails at startup.
- `runtime-command-validation.mjs` is the executable boundary schema for every
  public runtime command.
- `agent-execution.mjs` runs the provider loop and dispatches visible tools.
- `state-schema.mjs` owns persisted-state defaults and migrations.
- `snapshot-query.mjs` projects internal state into client read models.
- `presence.mjs` keeps who is on which ticket or wiki page, in memory only.
  `setPresence` heartbeats skip the command queue, persistence and the audit
  log; only arrivals, moves and departures notify viewers.

Shutdown rejects new runtime commands, workflow events and dispatches, aborts
active jobs, and drains admitted commands and complete job cleanup before closing persistence.
Wait for `close()` to finish before reopening the same storage directory.
- `ticket-run.mjs` coordinates idempotent ticket-to-workflow execution.
- `work-execution.mjs` and `workflow-references.mjs` expose narrow cross-owner
  queries instead of allowing Work to traverse another module's storage.

Runtime snapshot views share the same authorization scope. `overview` omits
sessions; `attention` includes only session status and decision summaries without
execution history or capability expansion. Exact session reads retain details.

Workflow run start/control/read commands are authorized here against the
persisted project and run principal, then delegated to Workflows. Run ownership,
legacy session adoption, lease lifecycle, attempts, and read DTO policy stay in
the Workflows module; client snapshots expose a bounded page and exact run
lookup uses `getWorkflowRun`.

Extract cohesive policy back into its owning module. Keep mutation ordering,
cross-module transactions, and fail-closed uncertainty handling here.

Runtime review artifacts come from the runner's immutable sealed capture,
validated against its digest. Do not route artifact capture through the model's
line-limited `read_file` preview: a valid single-line JSON evidence file may be
larger than that preview. Attachment storage still enforces its own size limits.
