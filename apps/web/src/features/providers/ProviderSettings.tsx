import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  command,
  type ProviderConnection,
  type RuntimeCommandInputMap,
  type RuntimeState,
} from '../../shared/api/runtime';
import { AuthControls } from './AuthControls';
import { providerForEndpoint } from './connect-endpoint';
import {
  modelRouteCandidateOptions,
  parseProviderOwner,
  providerAdministrationModel,
} from './provider-admin';
import { modelRouteRows, providerConnectionRows } from './provider-inventory';
import './providers.css';
import { Select } from '../../shared/ui/Select';
import { formatDateTime } from '../../shared/lib/time';
import { errorMessage } from '../../shared/lib/error';
import { parseList } from '../../shared/lib/list';
import { confirmAction } from '../../shared/ui/ConfirmDialog';

type Notice = { kind: 'status' | 'alert'; text: string } | undefined;

function publicError(caught: unknown) {
  return errorMessage(caught, 'The provider operation failed.');
}

type ProviderRun = <
  Action extends
    | 'probeProviderConnection'
    | 'rotateProviderCredential'
    | 'revokeProviderCredential'
    | 'revokeProviderConnection',
>(
  action: Action,
  input: RuntimeCommandInputMap[Action],
  success: string,
) => Promise<void>;

function TestConnection({
  connection,
  disabled,
  testing,
  run,
  identity,
}: {
  connection: ProviderConnection;
  disabled: boolean;
  testing: boolean;
  run: ProviderRun;
  identity: RuntimeCommandInputMap['probeProviderConnection'];
}) {
  return (
    <button
      className="secondary"
      type="button"
      disabled={disabled || connection.state === 'revoked'}
      onClick={() => void run('probeProviderConnection', identity, 'Connection tested.')}
    >
      {testing ? 'Testing…' : 'Test connection'}
    </button>
  );
}

/** A key-based connection's actions. A subscription signs in instead (see AuthControls). */
function ConnectionActions({
  connection,
  organizationId,
  disabled,
  testing,
  run,
}: {
  connection: ProviderConnection;
  organizationId: string;
  disabled: boolean;
  testing: boolean;
  run: ProviderRun;
}) {
  const secret = useRef<HTMLInputElement>(null);
  const identity = {
    organizationId,
    connectionId: connection.id,
    expectedRevision: connection.revision,
  };
  return (
    <div className="provider-actions">
      <TestConnection
        connection={connection}
        disabled={disabled}
        testing={testing}
        run={run}
        identity={identity}
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const credentialValue = secret.current?.value ?? '';
          if (secret.current) secret.current.value = '';
          if (credentialValue)
            void run(
              'rotateProviderCredential',
              { ...identity, credentialValue },
              'Credential replaced. This browser didn’t keep a copy.',
            );
        }}
      >
        <label className="sr-only" htmlFor={`rotate-${connection.id}`}>
          New key or token for {connection.displayName}
        </label>
        <input
          id={`rotate-${connection.id}`}
          ref={secret}
          type="password"
          autoComplete="new-password"
          placeholder="New key or token"
          disabled={disabled || connection.state === 'revoked'}
        />
        <button className="secondary" disabled={disabled || connection.state === 'revoked'}>
          Replace
        </button>
      </form>
      <button
        className="secondary"
        type="button"
        disabled={disabled || connection.credentialRef.kind === 'none'}
        onClick={async () => {
          if (
            !(await confirmAction(`Remove the saved credential for ${connection.displayName}?`, {
              confirmLabel: 'Remove',
            }))
          )
            return;
          void run('revokeProviderCredential', identity, 'Saved credential removed.');
        }}
      >
        Remove saved credential
      </button>
      <button
        className="secondary"
        type="button"
        disabled={disabled || connection.state === 'revoked'}
        onClick={async () => {
          if (
            !(await confirmAction(
              `Disconnect ${connection.displayName}? Agents can no longer use it.`,
              { confirmLabel: 'Disconnect' },
            ))
          )
            return;
          void run(
            'revokeProviderConnection',
            { ...identity, reason: 'Revoked by an organization administrator in the web client.' },
            'Disconnected.',
          );
        }}
      >
        Disconnect
      </button>
    </div>
  );
}

export function ProviderSettings({ state }: { state: RuntimeState }) {
  const connections = providerConnectionRows(
    state.providerConnections ?? [],
    state.modelOfferings ?? [],
    state.auth.connected,
  );
  const routes = modelRouteRows(state.modelRoutes ?? [], state.modelOfferings ?? []);
  const administration = providerAdministrationModel(state);
  const candidateOptions = useMemo(
    () => modelRouteCandidateOptions(state.providerConnections ?? [], state.modelOfferings ?? []),
    [state.providerConnections, state.modelOfferings],
  );
  const credential = useRef<HTMLInputElement>(null);
  // The running action and its connection, so only that button says it is working.
  const [pending, setPending] = useState('');
  const busy = pending !== '';
  const [notice, setNotice] = useState<Notice>();

  async function run<Action extends keyof RuntimeCommandInputMap>(
    action: Action,
    input: RuntimeCommandInputMap[Action],
    success: string,
  ) {
    setPending(`${action}:${'connectionId' in input ? input.connectionId : ''}`);
    setNotice(undefined);
    try {
      await command(action, input);
      setNotice({ kind: 'status', text: success });
    } catch (caught) {
      setNotice({ kind: 'alert', text: publicError(caught) });
    } finally {
      setPending('');
    }
  }

  function createConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const secret = credential.current?.value ?? '';
    if (credential.current) credential.current.value = '';
    if (!administration.organizationId) {
      setNotice({ kind: 'alert', text: 'Select an organization context first.' });
      return;
    }
    const monthlyBudgetUsd = Number(data.get('monthlyBudgetUsd') || 0);
    const maximumConcurrency = Number(data.get('maximumConcurrency') || 0);
    void run(
      'createProviderConnection',
      {
        organizationId: administration.organizationId,
        providerId: providerForEndpoint(String(data.get('endpoint') ?? '').trim()),
        displayName: String(data.get('displayName') ?? '').trim(),
        owner: parseProviderOwner(String(data.get('owner') ?? '')),
        endpoint: { origin: String(data.get('endpoint') ?? '').trim() },
        ...(secret ? { credentialValue: secret } : { credentialRef: { kind: 'none' } }),
        governance: {
          ...(monthlyBudgetUsd > 0 ? { monthlyBudgetUsd } : {}),
          ...(maximumConcurrency > 0 ? { maximumConcurrency } : {}),
        },
      },
      'Provider connection created. Test it to list its models.',
    );
  }

  function createRoute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!administration.organizationId) {
      setNotice({ kind: 'alert', text: 'Select an organization context first.' });
      return;
    }
    const selected = [String(data.get('primary') ?? ''), String(data.get('fallback') ?? '')]
      .filter(Boolean)
      .map((value) => candidateOptions.find((candidate) => candidate.value === value))
      .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate));
    const unique = selected.filter(
      (candidate, index) => selected.findIndex((item) => item.value === candidate.value) === index,
    );
    if (!unique.length) {
      setNotice({ kind: 'alert', text: 'Choose at least one tested model.' });
      return;
    }
    const costLimit = Number(data.get('costLimit') || 0);
    void run(
      'createModelRoute',
      {
        organizationId: administration.organizationId,
        name: String(data.get('routeName') ?? '').trim(),
        purposes: parseList(String(data.get('purposes') ?? '')),
        candidates: unique.map(({ connectionId, offeringId }) => ({ connectionId, offeringId })),
        policy: {
          fallback: unique.length > 1 ? 'not-sent-or-rejected' : 'never',
          ...(costLimit > 0 ? { maximumEstimatedCostUsdPerTurn: costLimit } : {}),
        },
      },
      'Model route created.',
    );
  }

  return (
    <div className="provider-settings">
      {notice && <p role={notice.kind}>{notice.text}</p>}
      <h2>Provider connections</h2>
      {connections.length ? (
        connections.map((connection) => {
          const record = state.providerConnections?.find((item) => item.id === connection.id);
          return (
            <article className="runtime-row provider-row" key={connection.id}>
              <div>
                <strong>{connection.name}</strong>
                <small>
                  {[
                    connection.owner,
                    connection.endpoint,
                    connection.offeringSummary,
                    connection.governance,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                {connection.lastProbeAt && (
                  <small>Last tested {formatDateTime(connection.lastProbeAt)}</small>
                )}
              </div>
              <span className={`run-status ${connection.state}`}>{connection.stateLabel}</span>
              {record?.credentialRef.kind === 'subscription' ? (
                <AuthControls state={state}>
                  {state.auth.connected &&
                    administration.canManage &&
                    administration.organizationId && (
                      <TestConnection
                        connection={record}
                        disabled={busy}
                        testing={pending === `probeProviderConnection:${record.id}`}
                        run={run}
                        identity={{
                          organizationId: administration.organizationId,
                          connectionId: record.id,
                          expectedRevision: record.revision,
                        }}
                      />
                    )}
                </AuthControls>
              ) : (
                administration.canManage &&
                record &&
                administration.organizationId && (
                  <ConnectionActions
                    connection={record}
                    organizationId={administration.organizationId}
                    disabled={busy}
                    testing={pending === `probeProviderConnection:${record.id}`}
                    run={run}
                  />
                )
              )}
            </article>
          );
        })
      ) : (
        <p className="field-hint">
          No provider connections yet. Add one below so agents can use a model.
        </p>
      )}

      {administration.canManage ? (
        <details className="disclosure provider-admin" open={!connections.length}>
          <summary>Add an API, gateway, local, or self-hosted connection</summary>
          <form className="runtime-form" onSubmit={createConnection}>
            <label>
              Display name
              <input name="displayName" required placeholder="Team inference" />
            </label>
            <label>
              Owner
              <Select name="owner" required defaultValue={administration.owners[0]?.value}>
                {administration.owners.map((owner) => (
                  <option key={owner.value} value={owner.value}>
                    {owner.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="wide">
              Endpoint (OpenAI-compatible, or https://api.anthropic.com for Claude)
              <input name="endpoint" type="url" required placeholder="https://api.openai.com/v1" />
            </label>
            <label>
              Credential
              <input
                ref={credential}
                name="credential"
                type="password"
                autoComplete="new-password"
                placeholder="Optional for local endpoints"
              />
            </label>
            <label>
              Monthly budget (USD)
              <input name="monthlyBudgetUsd" type="number" min="0" step="0.01" />
            </label>
            <label>
              Most requests at once
              <input name="maximumConcurrency" type="number" min="1" step="1" />
            </label>
            <button className="primary" disabled={busy}>
              {pending === 'createProviderConnection:' ? 'Adding…' : 'Add connection'}
            </button>
          </form>
        </details>
      ) : (
        <p className="permission-note">{administration.permissionMessage}</p>
      )}

      <h2>Model routes</h2>
      {routes.length ? (
        routes.map((route) => (
          <article className="runtime-row" key={route.id}>
            <div>
              <strong>{route.name}</strong>
              <small>{route.detail}</small>
              {route.policy && <small>{route.policy}</small>}
            </div>
            <span className={`run-status ${route.state}`}>{route.stateLabel}</span>
          </article>
        ))
      ) : (
        <p className="field-hint">
          No model routes yet. A route chooses which model handles each kind of work, and what to
          use if it’s unavailable.
        </p>
      )}

      {administration.canManage && (
        <details
          className="disclosure provider-admin"
          open={!routes.length && candidateOptions.length > 0}
        >
          <summary>Add a model route</summary>
          {candidateOptions.length ? (
            <form className="runtime-form" onSubmit={createRoute}>
              <label>
                Route name
                <input name="routeName" required placeholder="Coding" />
              </label>
              <label>
                Purposes <span className="field-hint">comma separated</span>
                <input name="purposes" placeholder="coding, review" />
              </label>
              <label className="wide">
                Primary model
                <Select name="primary" required defaultValue="">
                  <option value="" disabled>
                    Choose a model
                  </option>
                  {candidateOptions.map((candidate) => (
                    <option key={candidate.value} value={candidate.value}>
                      {candidate.label}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="wide">
                Safe fallback (optional)
                <Select name="fallback" defaultValue="">
                  <option value="">No fallback</option>
                  {candidateOptions.map((candidate) => (
                    <option key={candidate.value} value={candidate.value}>
                      {candidate.label}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                Maximum estimated cost per turn (USD)
                <input name="costLimit" type="number" min="0" step="0.0001" />
              </label>
              <button className="primary" disabled={busy}>
                {pending === 'createModelRoute:' ? 'Adding…' : 'Add route'}
              </button>
            </form>
          ) : (
            <p>Test a provider connection before creating a route.</p>
          )}
        </details>
      )}

      {/* The sign-in sits on the subscription's connection row; this is for a context without one. */}
      {!state.providerConnections?.some(
        (connection) => connection.credentialRef.kind === 'subscription',
      ) && (
        <>
          <h2>ChatGPT subscription</h2>
          <AuthControls state={state} />
        </>
      )}
    </div>
  );
}
