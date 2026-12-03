# Execution

Owns environments, repository runners, pools, placement eligibility, assignment,
capacity, and retained command evidence. It does not own provider conversations
or workflow transitions.

Queued placement refreshes unavailable managed local/SSH runner health before selecting a runner.
Only enabled, authorized candidates within the effective placement are probed;
disabled or drained runners and uncertain assignments are not retried. Checks
share an in-flight probe per runner and back off from 30 seconds to five minutes.
Failed checks retain their reason and next-check time across daemon restarts.
Recovery confirms required capabilities and preserves existing workspace pins.
Outbound enrolled runners and revoked machine identities are never revived by
this managed-runner recovery path.

Local and SSH runners must expose equivalent behavior. Never reroute an attempt
after provisioning may have begun without explicit reconciliation.

Runner, environment, placement, and scheduler commands are registered through
the control-plane module command registry. Session command and terminal control
uses the session command registry after runtime verifies the control lease.

`createExecution` also exposes two domain-only interfaces:

- `access` owns organization-scoped environment and runner-pool bindings. Placement
  requires an applicable `use` or `administer` binding and applies its profile,
  repository, and schedule constraints before considering runner capacity.
- `enrollment` issues short-lived, single-use, organization/environment-scoped
  bearer tokens and exchanges them for bounded runner machine identities after
  attestation. Redemption returns a machine credential once; only its digest is
  retained. Rotation replaces the credential immediately and revocation takes
  the runner offline. Raw credentials are never returned in snapshots.
- `channelGrants` owns short-lived terminal and direct-channel grants pinned to
  the actor, tenant, project, session, runner, environment, workspace, control
  lease, and execution-grant digest. `runnerChannels` is the fail-closed
  runner-facing validator and requires both the runner machine credential and
  the exact channel grant. Renewal rotates the grant token; revocation and any
  live binding change invalidate it.
- `capacity` owns organization- and pool-scoped capacity demand evidence. It
  records desired versus observed capacity, manual drain state, immutable
  runtime/image revisions, authority ceilings, and budget ceilings. Its provider
  port is deliberately observation-only: placement can report exhaustion, but
  it cannot create, scale, drain, or destroy runners.

The only production capacity provider is `static`. The deterministic fake
adapter exists for contract and acceptance testing and exposes the same
observation-only surface. Adding automatic capacity lifecycle operations requires
a separate approved specification; those methods must not be added to placement.

HTTP and the control plane may adapt these interfaces, but authorization and
token-state decisions remain inside this module. Enrollment does not use SSH host
credentials and cannot widen its configured authority ceiling or self-assign
projects and pools.

The current native terminal adapter still returns an OS-local tmux/SSH attach
descriptor to an already authenticated client. Runtime wraps every descriptor
response in a short-lived terminal grant, but tmux and SSH cannot themselves
enforce that application token. Deployments must therefore treat access to the
daemon OS account and SSH agent as an outer trust boundary until the direct
runner channel consumes `runnerChannels` before attach.

## Project secrets in commands

`shell` and `start_command` carry the project's secrets for the runner's
environment as `secretEnv`; no other tool or the native terminal gets them. The
runner checks their names and passes them only through the process environment:
a sandbox then starts from an environment holding just the secrets instead of
`--clearenv`, so values never appear on a command line. Every result, progress
update, retained log chunk and error is masked with `redaction.mjs` (`***`)
before it is kept or returned. A value split across two output polls can escape
masking in the retained log; the preview, which is whole, is still masked.
Agents are told the secret names, never values.
