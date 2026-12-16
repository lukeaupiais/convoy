# Runner package

Provider-neutral machinery for agent loops, supervised commands, terminals, and
worker RPC. This package owns execution mechanics; daemon policy decides when an
operation is allowed and which runner receives it.

All long-running operations need explicit cancellation, bounded output, terminal
state, and disconnect semantics. A lost transport after mutation is not success.
Tests live in `tests/runner`.

## Code intelligence

DeepThought reaches agents as a normal plugin: its own `deepthought-mcp` server,
packaged in the DeepThought repository's `plugin/` folder and added in
Settings > Plugins. See `docs/architecture/extensions.md` for how plugins run.

Foreground and supervised shell commands accept up to 32,000 characters, so
ordinary multiline scripts and evidence writes fit in one operation. Oversized
commands report the measured length, limit and recovery. Execution grants,
sandboxing, timeouts and the daemon's aggregate argument bound still apply.

Disposable runtime operations serialize inside each worker while retaining the
durable lock against other workers and abandoned operations. Container creation,
start and readiness share the configured startup deadline, bounded by total
runtime lifetime. Interrupted creation is reconciled using the recorded name,
identity label, image and resource envelope; missing identity evidence remains
uncertain. Independent expiry is installed before container creation.

SDK runtime probes run only after a workspace is known and its configured and
canonical interpreter paths have been checked. Manually created adapters defer
probing until their first query unless `workingDirectory` is supplied to the
factory. Default runner discovery checks health before advertising the adapter.
