import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import {
  command,
  owns,
  type RuntimeState,
  type Ticket,
  type Placement,
  type RuntimeAction,
} from '../../shared/api/runtime';
import { newId } from '../../shared/lib/browser';
import { Select } from '../../shared/ui/Select';
import { SessionControls } from '../sessions';
import './ticket-execution.css';
import { ProfilePicker, profileRef } from '../library';
import { WorkflowRecoveryNotice, WorkflowRunDetails } from '../workflows';
import { errorMessage } from '../../shared/lib/error';
import { assignmentStateLabel } from '../../shared/lib/assignment';
import { defaultModel, modelChoices } from '../../shared/lib/models';

const checkEnvironmentStates: Record<string, string> = {
  running: 'Running',
  stopping: 'Stopping',
  sealed: 'Saved for review',
  destroyed: 'Removed',
};

export function TicketExecution({
  state,
  ticket,
  runtimeAvailable = true,
  focusRecovery = false,
  onOpenTicketMessages,
  onOpenWorkflowRun,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable?: boolean;
  focusRecovery?: boolean;
  onOpenTicketMessages?: () => void;
  onOpenWorkflowRun?: (runId: string) => void;
}) {
  const session = state.sessions.find(
    (s) => s.id === ticket.executionSessionId && s.activeTicketId === ticket.id,
  );
  const project = state.projects.find((value) => value.id === ticket.projectId);
  const versions = [
    ...new Map(
      state.workflows
        .filter(
          (w) =>
            w.organizationId === project?.organizationId &&
            (!w.projectId || w.projectId === ticket.projectId) &&
            (!w.teamId || w.teamId === project?.teamId),
        )
        .map((w) => [w.id, w]),
    ).values(),
  ];
  const defaultWorkflowId =
    state.defaultWorkflowIds?.projects[ticket.projectId] ??
    state.defaultWorkflowIds?.organizations[project?.organizationId ?? ''];
  const initialWorkflow =
    versions.find((w) => w.id === ticket.workflow?.id) ??
    versions.find((w) => w.id === defaultWorkflowId) ??
    versions[0];
  const [workflow, setWorkflow] = useState(
    initialWorkflow ? `${initialWorkflow.id}@${initialWorkflow.version}` : '',
  );
  const [target, setTarget] = useState(session?.id ?? 'new');
  const [environment, setEnvironment] = useState('inherit');
  const [model, setModel] = useState(() => defaultModel(state, session?.model));
  const choices = modelChoices(state);
  // Any connected provider can run a ticket, through a model route or the ChatGPT subscription.
  const ready = choices.some((choice) => choice.id === model && choice.ready);
  const [profile, setProfile] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const request = useRef('');
  const recoveryHeading = useRef<HTMLHeadingElement>(null);
  const [pendingRequest, setPendingRequest] = useState(false);
  useEffect(() => {
    if (focusRecovery) recoveryHeading.current?.focus();
  }, [focusRecovery, session?.id]);
  const active = !!session?.flow && !['completed', 'cancelled'].includes(session.flow.status);
  const busy =
    !!session &&
    ['running', 'queued', 'waiting_approval', 'waiting_question'].includes(session.status);
  const selectedSession = state.sessions.find((s) => s.id === target);
  const fixed = !!selectedSession?.workspace;
  const chosenWorkflow = versions.find((w) => `${w.id}@${w.version}` === workflow);
  const inheritedProfile =
    chosenWorkflow?.capabilityProfile ??
    selectedSession?.capabilityProfile ??
    state.capabilities?.projectProfiles[ticket.projectId];
  const effectiveRef = profile ? profileRef(state, profile) : inheritedProfile;
  const effectiveProfile = state.capabilities?.profiles.find(
    (p) => p.id === effectiveRef?.id && p.version === effectiveRef?.version,
  );
  const missingSkills = [
    ...new Set((chosenWorkflow?.nodes ?? []).flatMap((node) => node.skills ?? [])),
  ].filter((name) => !effectiveProfile?.skills.some((skill) => skill.name === name));
  const profileError =
    effectiveRef && !effectiveProfile
      ? 'This profile version isn’t available.'
      : (effectiveProfile || chosenWorkflow?.capabilityProfile) && missingSkills.length
        ? `Missing skills: ${missingSkills.join(', ')}`
        : '';

  const eligible = state.sessions.filter(
    (s) =>
      (!s.projectId || s.projectId === ticket.projectId) &&
      (!s.activeTicketId || s.activeTicketId === ticket.id),
  );
  useEffect(() => {
    if (!session || !owns(session) || !runtimeAvailable) return;
    const timer = setInterval(
      () => void command('heartbeat', { sessionId: session.id }).catch(() => {}),
      25000,
    );
    return () => clearInterval(timer);
  }, [session?.id, session?.lease?.client, runtimeAvailable]);
  async function act(action: RuntimeAction, input: object = {}) {
    if (!session || working || !runtimeAvailable) return;
    setWorking(true);
    setError('');
    try {
      if (!owns(session))
        await command('claim', { sessionId: session.id, label: 'Ticket execution' });
      await command(action, { sessionId: session.id, ...input });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }
  async function launch() {
    if (working || !runtimeAvailable) return;
    const chosen = versions.find((w) => `${w.id}@${w.version}` === workflow);
    if (!chosen) {
      setError('Choose a published workflow.');
      return;
    }
    const placement: Placement = environment.startsWith('runner:')
      ? { mode: 'pinned', runnerId: environment.slice(7) }
      : environment.startsWith('pool:')
        ? { mode: 'pool', poolId: environment.slice(5) }
        : { mode: environment as 'inherit' | 'none' };
    setWorking(true);
    setError('');
    request.current ||= newId();
    setPendingRequest(true);
    try {
      await command('runTicket', {
        ticketId: ticket.id,
        revision: ticket.revision,
        requestId: request.current,
        ...(profile ? { profile: profileRef(state, profile) } : {}),
        mode: target === 'new' ? 'new' : 'continue',
        sessionId: target === 'new' ? undefined : target,
        workflowId: chosen.id,
        workflowVersion: chosen.version ?? 1,
        placement: fixed ? { mode: 'inherit' } : placement,
        model,
      });
      request.current = '';
      setPendingRequest(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }
  return (
    <section className="ticket-execution" aria-label="Run">
      {error && (
        <p role="alert" className="execution-error">
          {error}
        </p>
      )}
      {session && (
        <>
          {focusRecovery && (
            <section className="ticket-recovery" aria-label="Ticket recovery">
              <header>
                <small>Current step</small>
                <h2 ref={recoveryHeading} tabIndex={-1}>
                  {(session.workflow?.nodes ?? session.workflow?.steps)?.find(
                    (node) => node.id === session.flow?.nodeId,
                  )?.name ?? 'Workflow step'}
                </h2>
              </header>
              <WorkflowRecoveryNotice session={session}>
                {session.flow?.instance &&
                  ['paused', 'interrupted', 'failed', 'awaiting_submission'].includes(
                    session.flow.status,
                  ) && (
                    <button
                      className="primary"
                      disabled={
                        working ||
                        busy ||
                        !runtimeAvailable ||
                        session.assignment?.state === 'uncertain'
                      }
                      onClick={() =>
                        void act('continueWorkflow', { instance: session.flow!.instance })
                      }
                    >
                      {working ? 'Continuing…' : 'Continue workflow'}
                    </button>
                  )}
              </WorkflowRecoveryNotice>
            </section>
          )}
          <SessionControls
            disclosure={focusRecovery}
            session={session}
            state={state}
            showWorkflowInteraction={false}
            runtimeAvailable={runtimeAvailable}
            openRecovery={focusRecovery}
            onOpenTicketMessages={onOpenTicketMessages}
            onOpenWorkflowRun={onOpenWorkflowRun}
            advancedContent={
              <>
                {session.verificationRuntime && (
                  <details>
                    <summary>
                      Check environment ·{' '}
                      {checkEnvironmentStates[session.verificationRuntime.state] ??
                        session.verificationRuntime.state}
                    </summary>
                    {session.verificationRuntime.setupError && (
                      <p>{session.verificationRuntime.setupError}</p>
                    )}
                    {session.verificationResetRequested ? (
                      <p>Reset requested. Continue the run to start a fresh environment.</p>
                    ) : (
                      ['awaiting_submission', 'paused', 'interrupted', 'failed'].includes(
                        session.status,
                      ) && (
                        <button
                          disabled={working || busy || !runtimeAvailable}
                          onClick={() =>
                            void act('resetVerificationRuntime', {
                              runtimeId: session.verificationRuntime!.id,
                              generation: session.verificationRuntime!.generation,
                            })
                          }
                        >
                          Reset environment
                        </button>
                      )
                    )}
                  </details>
                )}
                <details className="execution-evidence">
                  <summary>Run details</summary>
                  <WorkflowRunDetails
                    session={session}
                    working={working || !runtimeAvailable}
                    onRefreshDiff={() => void act('diff')}
                  />
                  {!focusRecovery &&
                    session.flow?.instance &&
                    ['paused', 'interrupted', 'failed', 'awaiting_submission'].includes(
                      session.flow.status,
                    ) && (
                      <button
                        className="primary"
                        disabled={working || !runtimeAvailable}
                        onClick={() =>
                          void act('continueWorkflow', { instance: session.flow!.instance })
                        }
                      >
                        Continue workflow
                      </button>
                    )}
                  <p className="execution-note">
                    {session.workspace
                      ? `${state.runners.find((r) => r.id === session.runnerId)?.name ?? 'Runner'} · ${session.workspace.branch}`
                      : (session.queueReason ?? 'No copy of the code set up yet')}
                    {session.assignment && ` · ${assignmentStateLabel(session.assignment.state)}`}
                  </p>
                </details>
              </>
            }
          />
        </>
      )}
      {!active && !busy && (
        <details className="execution-setup" open={!session?.flow}>
          <summary>{session?.flow ? 'Run again' : 'Run this ticket'}</summary>
          <div className="execution-fields">
            <label>
              Profile
              <ProfilePicker
                state={state}
                value={profile}
                emptyLabel="Default"
                onChange={setProfile}
                disabled={working || pendingRequest || !runtimeAvailable}
              />
            </label>
            <label>
              Workflow
              <Select
                aria-label="Run workflow"
                value={workflow}
                disabled={working || pendingRequest || !runtimeAvailable}
                onChange={(e) => setWorkflow(e.target.value)}
              >
                <option value="" disabled>
                  Choose workflow
                </option>
                {versions.map((w) => (
                  <option key={w.id} value={`${w.id}@${w.version}`}>
                    {w.name} · v{w.version}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              Agent chat
              <Select
                value={target}
                disabled={working || pendingRequest || !runtimeAvailable}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setEnvironment('inherit');
                }}
              >
                <option value="new">New chat</option>
                {eligible.map((s) => (
                  <option key={s.id} value={s.id}>
                    Continue · {s.title}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              Environment
              <Select
                value={fixed ? 'inherit' : environment}
                disabled={fixed || working || pendingRequest || !runtimeAvailable}
                onChange={(e) => setEnvironment(e.target.value)}
              >
                <option value="inherit">
                  {fixed ? 'Keep the current copy of the code' : 'Ticket or project default'}
                </option>
                <option value="none">Text replies only</option>
                {state.runnerPools.map((p) => (
                  <option key={p.id} value={`pool:${p.id}`}>
                    Pool · {p.name}
                  </option>
                ))}
                {state.runners
                  .filter((r) => r.enabled && r.projectIds.includes(ticket.projectId))
                  .map((r) => (
                    <option key={r.id} value={`runner:${r.id}`}>
                      {r.name} ·{' '}
                      {state.environments.find((e) => e.id === r.environmentId)?.name ??
                        'Unavailable environment'}
                      {!r.online ? ' · offline' : ''}
                    </option>
                  ))}
              </Select>
            </label>
            <label>
              Model
              <Select
                value={model}
                disabled={working || pendingRequest || !runtimeAvailable}
                onChange={(e) => setModel(e.target.value)}
              >
                {choices.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.name}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <details className="execution-evidence">
            <summary>
              Capabilities ·{' '}
              {effectiveProfile
                ? `${effectiveProfile.name} v${effectiveProfile.version}`
                : 'Agent defaults'}
            </summary>
            {profileError && <p role="alert">{profileError}</p>}
            {!!missingSkills.length && !profileError && (
              <p>Skills unavailable with agent defaults: {missingSkills.join(', ')}</p>
            )}
            {effectiveProfile && (
              <>
                <p>
                  Tools:{' '}
                  {effectiveProfile.tools
                    .map(
                      (ref) =>
                        state.capabilities?.tools.find((tool) => tool.id === ref.id)?.name ??
                        ref.id,
                    )
                    .join(', ') || 'None'}
                </p>
                <p>
                  Skills:{' '}
                  {effectiveProfile.skills
                    .map((skill) => `${skill.name} v${skill.version}`)
                    .join(', ') || 'None'}
                </p>
              </>
            )}
          </details>
          <p className="execution-note">
            {target === 'new'
              ? 'Starts a new chat with the ticket description as context. Earlier chats and their copies of the code aren’t carried over.'
              : 'Keeps this chat’s context and its copy of the code.'}
          </p>
          {!ready && (
            <p className="execution-provider" role="status">
              {choices.some((choice) => choice.ready) ? (
                'This model’s provider isn’t connected. Choose another model to start.'
              ) : (
                <>
                  <a href="#/settings/providers">Connect a model provider</a> before starting.
                </>
              )}
            </p>
          )}
          <button
            className="primary"
            disabled={working || !runtimeAvailable || !workflow || !!profileError || !ready}
            onClick={() => void launch()}
          >
            <Play size={14} />
            {working ? 'Starting…' : pendingRequest ? 'Retry same run request' : 'Run ticket'}
          </button>
          {pendingRequest && !working && (
            <button
              className="secondary"
              disabled={!runtimeAvailable}
              onClick={() => {
                request.current = '';
                setPendingRequest(false);
              }}
            >
              Change launch settings
            </button>
          )}
        </details>
      )}
    </section>
  );
}
