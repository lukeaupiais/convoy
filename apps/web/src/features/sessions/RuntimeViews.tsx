import { useState, type ReactNode } from 'react';
import { command, owns, type RuntimeAction } from '../../shared/api/runtime';
import type { RuntimeState, Session } from '../../shared/api/runtime';
import './runtime.css';
import { sessionStatus } from './sessionMonitor';
import { SessionCapabilities } from '../library';
import {
  WorkflowActivityHistory,
  WorkflowRunDetails,
  WorkflowRunInteraction,
  requiredGateActivityTarget,
  workflowHumanTaskActions,
  workflowStepKindLabels,
} from '../workflows';
import { Select } from '../../shared/ui/Select';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { errorMessage } from '../../shared/lib/error';
import { assignmentStateLabel } from '../../shared/lib/assignment';
import { instructionScopeLabel } from '../../shared/lib/instruction-scope';

/** `create_ticket` → "Create ticket". */
const operationLabel = (operation: string) =>
  operation.charAt(0).toUpperCase() + operation.slice(1).replaceAll('_', ' ');

export function SessionControls({
  session: s,
  state,
  inlineChat = false,
  interactionOnly = false,
  settingsOnly = false,
  advancedContent,
  showWorkflowInteraction = true,
  runtimeAvailable = true,
  openRecovery = false,
  disclosure = false,
  onOpenTicketMessages,
  onOpenWorkflowRun,
  onManageAgents,
}: {
  session: Session;
  state: RuntimeState;
  inlineChat?: boolean;
  interactionOnly?: boolean;
  settingsOnly?: boolean;
  advancedContent?: ReactNode;
  showWorkflowInteraction?: boolean;
  runtimeAvailable?: boolean;
  openRecovery?: boolean;
  disclosure?: boolean;
  onOpenTicketMessages?: () => void;
  onOpenWorkflowRun?: (runId: string) => void;
  onManageAgents?: () => void;
}) {
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [runnerId, setRunnerId] = useState(s.runnerId ?? '');
  const [workingDirectory, setWorkingDirectory] = useState(s.workingDirectory ?? '');
  const [workflow, setWorkflow] = useState(s.workflow?.id ?? '');
  const [answer, setAnswer] = useState('');
  const busy = ['running', 'waiting_approval', 'waiting_question'].includes(s.status);
  const owned = owns(s);
  const compact = interactionOnly || settingsOnly;
  const canAct = owned || compact;
  const activeNodeId = s.flow?.nodeId;
  const approvalTargetNodeId = requiredGateActivityTarget(s, state.workflowActivities);
  const preparedActivityReservation =
    s.flow &&
    state.workflowRuns
      ?.find((run) => run.id === s.flow?.id)
      ?.activityReservations?.find(
        (value) =>
          value.gateNodeId === s.flow?.nodeId &&
          value.gateInstance === s.flow?.instance &&
          value.targetNodeId === approvalTargetNodeId &&
          !value.consumedAt,
      );
  async function ensureControl() {
    if (compact && !owned) await command('claim', { sessionId: s.id, label: 'Web chat' });
  }
  async function withControl<T>(action: () => Promise<T>) {
    await ensureControl();
    return action();
  }
  const humanActions = workflowHumanTaskActions(s);
  const controlledHumanActions = {
    ...humanActions,
    submitHumanResponse: humanActions.submitHumanResponse
      ? (values: Record<string, unknown>) =>
          withControl(() => humanActions.submitHumanResponse!(values))
      : undefined,
    captureHumanDocument: humanActions.captureHumanDocument
      ? (file: File) => withControl(() => humanActions.captureHumanDocument!(file))
      : undefined,
    prepareHumanReview: humanActions.prepareHumanReview
      ? (input: Parameters<NonNullable<typeof humanActions.prepareHumanReview>>[0]) =>
          withControl(() => humanActions.prepareHumanReview!(input))
      : undefined,
    decideHumanOutcome: humanActions.decideHumanOutcome
      ? (input: Parameters<NonNullable<typeof humanActions.decideHumanOutcome>>[0]) =>
          withControl(() => humanActions.decideHumanOutcome!(input))
      : undefined,
  };
  async function act(action: RuntimeAction, extra = {}): Promise<boolean> {
    if (working || !runtimeAvailable) return false;
    setWorking(true);
    setError('');
    try {
      await ensureControl();
      await command(action, { sessionId: s.id, ...extra });
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setWorking(false);
    }
  }
  const visitedNodeIds = new Set(s.flow?.history?.map((entry) => entry.nodeId) ?? []);
  const effectKey =
    s.flow?.id && s.flow.instance && s.flow.nodeId
      ? `${s.flow.id}:${s.flow.instance}:${s.flow.nodeId}`
      : '';
  const pendingEffect = state.workflowEffects?.find(
    (effect) =>
      effect.effectKey === effectKey && ['pending', 'uncertain', 'blocked'].includes(effect.status),
  );
  const triggerFailures = (state.automationDecisions ?? []).filter(
    (decision) =>
      String(decision.ticketId) === String(s.activeTicketId ?? s.id) &&
      ['failed', 'blocked_active'].includes(decision.status),
  );
  const [recoveryTicketId, setRecoveryTicketId] = useState('');
  async function reconcileEffect(resolution: 'applied' | 'not_applied') {
    if (
      !pendingEffect ||
      !s.flow ||
      !canAct ||
      !(await confirmAction(
        resolution === 'applied' && pendingEffect.operation === 'create_ticket'
          ? 'Confirm it happened, and that it created the ticket you chose?'
          : resolution === 'applied'
            ? 'Confirm it happened?'
            : 'Confirm it didn’t happen? The run can then continue, and Convoy won’t try this step again on its own.',
        {
          confirmLabel: resolution === 'applied' ? 'It happened' : 'It didn’t happen',
          danger: false,
        },
      ))
    )
      return;
    if (
      resolution === 'applied' &&
      pendingEffect.operation === 'create_ticket' &&
      !recoveryTicketId
    ) {
      setError('Choose the ticket this step already created.');
      return;
    }
    const reconciled = await act('reconcileWorkflowEffect', {
      instance: s.flow.instance,
      effectKey,
      resolution,
      ...(resolution === 'applied' && pendingEffect.operation === 'create_ticket'
        ? { result: { id: Number(recoveryTicketId) } }
        : {}),
    });
    if (reconciled && resolution === 'applied') setRecoveryTicketId('');
  }
  const configuration = (
    <div className={`session-configuration${settingsOnly ? '' : ' runtime-toolbar'}`}>
      <label>
        Runner
        <Select
          value={runnerId}
          disabled={!runtimeAvailable || busy || !!s.workspace}
          onChange={(e) => setRunnerId(e.target.value)}
        >
          <option value="">Same as the ticket or project</option>
          {state.runners.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ·{' '}
              {state.environments.find((e) => e.id === r.environmentId)?.name ??
                'Unavailable environment'}
            </option>
          ))}
        </Select>
      </label>
      <label>
        Workflow
        <Select
          disabled={
            !runtimeAvailable ||
            (settingsOnly && !!s.flow && !['completed', 'cancelled'].includes(s.flow.status))
          }
          value={workflow}
          onChange={(e) => setWorkflow(e.target.value)}
        >
          <option value="">No workflow</option>
          {[...new Map(state.workflows.map((w) => [w.id, w])).values()].map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} v{w.version}
            </option>
          ))}
        </Select>
      </label>
      {(runnerId || s.assignment?.runnerId || s.workspace) && (
        <details className="session-working-directory">
          <summary>Working directory</summary>
          <label>
            Directory
            <input
              placeholder="Repository root"
              value={workingDirectory}
              disabled={
                !runtimeAvailable ||
                busy ||
                working ||
                (!!s.flow && !['completed', 'cancelled'].includes(s.flow.status))
              }
              onChange={(event) => setWorkingDirectory(event.target.value)}
            />
          </label>
          <p className="muted">Relative to the workspace. Applies when starting new work.</p>
        </details>
      )}
      <button
        className="secondary"
        disabled={
          !canAct ||
          busy ||
          working ||
          !runtimeAvailable ||
          (!!s.flow && !['completed', 'cancelled'].includes(s.flow.status))
        }
        title={
          settingsOnly && s.flow && !['completed', 'cancelled'].includes(s.flow.status)
            ? 'Settings can’t change while this workflow is running'
            : undefined
        }
        onClick={() => act('configure', { runnerId, workflow, workingDirectory })}
      >
        {settingsOnly ? 'Apply' : 'Apply settings'}
      </button>
    </div>
  );
  const inspection = (
    <>
      <fieldset className="session-capabilities-readonly" disabled={!runtimeAvailable}>
        <legend className="sr-only">Agent capabilities</legend>
        <SessionCapabilities
          state={state}
          session={s}
          acquireControl={compact ? ensureControl : undefined}
          onManageAgents={runtimeAvailable ? onManageAgents : undefined}
        />
      </fieldset>
      {!runtimeAvailable && onManageAgents && (
        <button type="button" className="secondary" onClick={onManageAgents}>
          Manage profiles
        </button>
      )}
      <details className="runtime-details">
        <summary>
          {settingsOnly ? 'Instructions in use' : 'Workspace, workflow and instructions'}
        </summary>
        <p>
          {s.workspace
            ? `${s.workspace.path} · ${s.workspace.branch}`
            : 'Chat only. No copy of the code is set up for this task yet.'}
        </p>
        {!settingsOnly && configuration}
        <p>
          A run keeps the instructions it started with. Apply to pick up newly published ones. They
          combine in this order: organization, user, project, reusable skill, environment, ticket.
        </p>
        {s.instructions.map((i) => (
          <details key={i.id}>
            <summary>
              {instructionScopeLabel[i.scope as keyof typeof instructionScopeLabel] ?? i.scope} ·{' '}
              {i.name} v{i.version}
            </summary>
            <pre>{i.content}</pre>
          </details>
        ))}
        {s.provenance && (
          <details>
            <summary>
              Context {s.provenance.contextEpoch?.id ?? 'legacy'} · {s.provenance.hash.slice(0, 12)}
            </summary>
            <p>
              Stable prefix {s.provenance.contextEpoch?.baselineHash.slice(0, 12) ?? 'not recorded'}
              {s.provenance.contextUpdates?.length
                ? ` · updates: ${s.provenance.contextUpdates.map((update) => update.kind).join(', ')}`
                : ''}
            </p>
            <pre>{s.provenance.systemPrompt}</pre>
          </details>
        )}
        <p>
          Open in a terminal:{' '}
          <code>npm run attach -- {s.id.startsWith('chat-') ? s.id : `CVY-${s.id}`}</code> · add{' '}
          <code>--read-only</code> to watch without typing.
        </p>
      </details>
      {s.workflow && (
        <details className="runtime-details">
          <summary>Workflow steps · version {s.workflow.version}</summary>
          <ol>
            {s.workflow.steps.map((step, index) => (
              <li key={step.id ?? `step-${index}`}>
                {visitedNodeIds.has(step.id ?? '') ? '✓ ' : step.id === activeNodeId ? '→ ' : ''}
                {step.name} ·{' '}
                {workflowStepKindLabels[step.kind as keyof typeof workflowStepKindLabels] ??
                  step.kind}
                {step.artifact && ' · ' + step.artifact.path}
              </li>
            ))}
          </ol>
        </details>
      )}
      {!s.flow && s.workspace && (
        <details className="runtime-details">
          <summary>Review changes and checks</summary>
          <button
            className="secondary"
            disabled={!canAct || busy || working || !runtimeAvailable}
            onClick={() => act('diff')}
          >
            Refresh diff
          </button>
          {s.review && (
            <>
              <pre>
                {s.review.status || 'No changes'}
                {`\n${s.review.diff}`}
              </pre>
              <p>
                Untracked files appear in status; inspect their content through an approved file
                read. {s.review.truncated && 'Output truncated.'}
              </p>
            </>
          )}
          {s.checks.map((c, i) => (
            <details key={i}>
              <summary>
                {c.code === 0 ? 'Passed' : 'Failed'} · {c.command}
              </summary>
              <pre>{c.output}</pre>
            </details>
          ))}
        </details>
      )}
    </>
  );
  const controls = (
    <div className="session-controls">
      {!compact && (
        <div className="runtime-toolbar">
          {!compact && <span className={`run-status ${s.status}`}>{sessionStatus(s)}</span>}
          {!compact && (
            <span className="muted">
              {s.lease && s.lease.expiresAt > Date.now()
                ? `Controlled by ${s.lease.label}`
                : 'No one in control'}
            </span>
          )}
          <button
            className="secondary"
            disabled={working || !runtimeAvailable}
            onClick={() => act(owned ? 'release' : 'claim', { label: 'Web chat' })}
          >
            {owned ? 'Release control' : 'Take control'}
          </button>
          {busy && (
            <button
              className="secondary"
              disabled={!canAct || working || !runtimeAvailable}
              onClick={() => act('stop')}
            >
              Stop run
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="chat-error">
          {error}
        </p>
      )}
      {!runtimeAvailable && (
        <p role="status">Reconnect to Convoy before changing these settings.</p>
      )}
      {s.queueReason && <p role="status">Queued: {s.queueReason}</p>}
      {!compact && s.assignment && (
        <p className="muted">
          Running on:{' '}
          {state.runners.find((r) => r.id === s.assignment!.runnerId)?.name ?? 'Unavailable runner'}{' '}
          ·{' '}
          {state.environments?.find((e) => e.id === s.assignment!.environmentId)?.name ??
            'Unavailable environment'}{' '}
          · {assignmentStateLabel(s.assignment.state)}
        </p>
      )}
      {s.assignment?.state === 'uncertain' && (
        <details className="approval-card" open={openRecovery}>
          <summary>Lost track of where this was running</summary>
          <p>{s.assignment.message}</p>
          <p>
            Check the computer it was running on and make sure nothing from before is still running,
            then clear this hold. This doesn’t move or retry the work.
          </p>
          <button
            className="secondary"
            disabled={!canAct || working || busy || !runtimeAvailable}
            onClick={async () => {
              if (
                await confirmAction(
                  'Have you checked on that computer that the earlier work stopped, and looked at what it did?',
                  { confirmLabel: 'It stopped', danger: false },
                )
              )
                void act('reconcileAssignment', {
                  token: s.assignment!.token,
                  confirmStopped: true,
                });
            }}
          >
            Confirm the earlier work stopped
          </button>
        </details>
      )}
      {(pendingEffect || triggerFailures.length > 0) && (
        <details className="runtime-details workflow-recovery" open={openRecovery}>
          <summary>A run needs your help to continue</summary>
          {pendingEffect &&
            (pendingEffect.status === 'blocked' ? (
              <div className="approval-card" role="status">
                <strong>Blocked: {operationLabel(pendingEffect.operation)}</strong>
                <p>
                  {pendingEffect.message ??
                    'An earlier ticket reply needs sorting out before this run can continue.'}
                </p>
                <p>
                  Check the earlier reply in the ticket’s Messages, then come back here and continue
                  the run. This attempt didn’t send it.
                </p>
                {onOpenTicketMessages && (
                  <button className="secondary" onClick={onOpenTicketMessages}>
                    Open ticket Messages
                  </button>
                )}
              </div>
            ) : (
              <div className="approval-card">
                <strong>Did this happen? {operationLabel(pendingEffect.operation)}</strong>
                <p>
                  {pendingEffect.message ??
                    'Convoy couldn’t confirm whether this step finished. Check, then say what happened.'}
                </p>
                {pendingEffect.operation === 'create_ticket' && (
                  <label>
                    The ticket it created
                    <Select
                      aria-label="The ticket it created"
                      value={recoveryTicketId}
                      onChange={(e) => setRecoveryTicketId(e.target.value)}
                    >
                      <option value="">Choose a ticket…</option>
                      {state.tickets.map((ticket) => (
                        <option key={ticket.id} value={ticket.id}>
                          CVY-{ticket.id} · {ticket.title}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                <div className="runtime-toolbar">
                  <button
                    className="primary"
                    disabled={
                      !canAct ||
                      working ||
                      !runtimeAvailable ||
                      (pendingEffect.operation === 'create_ticket' && !recoveryTicketId)
                    }
                    onClick={() => void reconcileEffect('applied')}
                  >
                    It happened
                  </button>
                  <button
                    className="secondary"
                    disabled={!canAct || working || !runtimeAvailable}
                    onClick={() => void reconcileEffect('not_applied')}
                  >
                    It didn’t happen
                  </button>
                </div>
              </div>
            ))}
          {triggerFailures.map((failure) => (
            <div className="approval-card" key={failure.triggerKey}>
              <strong>
                {failure.status === 'blocked_active' ? 'Held automation' : 'Failed automation'} · v
                {failure.workflowVersion}
              </strong>
              <p>
                {failure.message ??
                  (failure.status === 'blocked_active'
                    ? 'Another run was active.'
                    : 'Could not start.')}
              </p>
              <small>{failure.triggerKey}</small>
              <button
                className="secondary"
                disabled={!canAct || working || busy || !runtimeAvailable}
                onClick={async () => {
                  if (
                    await confirmAction('Try this automation again?', {
                      confirmLabel: 'Try again',
                      danger: false,
                    })
                  )
                    void act('retryAutomationDecision', {
                      taskId: failure.ticketId,
                      triggerKey: failure.triggerKey,
                    });
                }}
              >
                Retry
              </button>
            </div>
          ))}
        </details>
      )}{' '}
      {!inlineChat && !s.flow && s.pendingQuestion && (
        <div className="approval-card">
          <strong>Agent question</strong>
          <p>{s.pendingQuestion.question}</p>
          <label>
            Your answer
            <textarea
              value={answer}
              disabled={!runtimeAvailable || working}
              onChange={(e) => setAnswer(e.target.value)}
            />
          </label>
          <button
            className="primary"
            disabled={!canAct || working || !runtimeAvailable || !answer.trim()}
            onClick={() => act('answerQuestion', { questionId: s.pendingQuestion!.id, answer })}
          >
            Send answer
          </button>
        </div>
      )}
      {showWorkflowInteraction && s.flow ? (
        <WorkflowRunInteraction
          session={s}
          workflowLabel={(workflowId) =>
            state.workflows.find((value) => value.id === workflowId)?.name
          }
          activityReservation={preparedActivityReservation}
          working={working || !canAct || !runtimeAvailable}
          onOpenWorkflowRun={onOpenWorkflowRun}
          actions={{
            ...controlledHumanActions,
            requiresActivityReservation: !!approvalTargetNodeId,
            canPrepareActivityApproval: canAct && runtimeAvailable,
            canShowPreparedActivityApproval: owned && runtimeAvailable,
            approvalControlKey: owned ? s.lease?.id : undefined,
            approvalContextKey: JSON.stringify([
              state.currentUser?.id,
              state.activeContext?.id,
              state.activeContext?.projectId,
              state.activeContext?.principal,
            ]),
            prepareActivityApproval: approvalTargetNodeId
              ? async () =>
                  withControl(
                    async () =>
                      (
                        await command('prepareWorkflowActivity', {
                          workflowRunId: s.flow!.id,
                          gateInstance: s.flow!.instance,
                          targetNodeId: approvalTargetNodeId,
                        })
                      ).result,
                  )
              : undefined,
            approveGate: (reservation) =>
              void act('approveGate', {
                instance: s.flow!.instance,
                ...(reservation
                  ? {
                      activityReservationId: reservation.id,
                      activityReservationDigest: reservation.digest,
                    }
                  : {}),
              }),
            requestChanges: (revisionFeedback) =>
              act('requestChanges', {
                instance: s.flow!.instance,
                feedback: revisionFeedback,
              }),
            continueRun: () => void act('continueWorkflow', { instance: s.flow!.instance }),
            answerQuestion: (questionId, value) =>
              void act('answerQuestion', { questionId, answer: value }),
            decideTool: (approvalId, allow) =>
              void act('decide', { approvalId, decision: allow ? 'allow_once' : 'deny' }),
            allowAlwaysTool: (approvalId) =>
              void act('decide', { approvalId, decision: 'allow_always' }),
            refreshDiff: () => void act('diff'),
            rework: () => void act('reviseSubmission', { instance: s.flow!.instance }),
            startRun: () => void act('startWorkflow'),
          }}
        />
      ) : showWorkflowInteraction && s.workflow ? (
        <div className="runtime-details">
          <strong>
            {s.workflow.name} · {s.workflow.steps[s.step]?.name ?? 'Ready'}
          </strong>
          <p>{s.workflow.steps[s.step]?.prompt}</p>
          <button
            className="primary"
            disabled={!canAct || working || busy || !runtimeAvailable}
            onClick={() => act('startWorkflow')}
          >
            Start workflow
          </button>
        </div>
      ) : null}
      {!interactionOnly && showWorkflowInteraction && s.flow && (
        <WorkflowActivityHistory session={s} />
      )}
      {!interactionOnly && showWorkflowInteraction && s.flow && (
        <details className="runtime-details" open={openRecovery}>
          <summary>Run details</summary>
          {s.flow.instance &&
            ['paused', 'interrupted', 'failed', 'awaiting_submission'].includes(s.flow.status) && (
              <button
                className="primary"
                disabled={!canAct || working || !runtimeAvailable}
                onClick={() => void act('continueWorkflow', { instance: s.flow!.instance })}
              >
                Continue workflow
              </button>
            )}
          <WorkflowRunDetails
            session={s}
            working={working || !canAct || !runtimeAvailable}
            onRefreshDiff={() => void act('diff')}
          />
        </details>
      )}
      {!interactionOnly &&
        (settingsOnly ? (
          <>
            {configuration}
            <details className="session-settings-advanced">
              <summary>Advanced</summary>
              {inspection}
              {advancedContent}
            </details>
          </>
        ) : (
          <>
            {inspection}
            {advancedContent}
          </>
        ))}
    </div>
  );
  if (!disclosure) return controls;
  const recoveryRequiresInspection =
    s.assignment?.state === 'uncertain' || !!pendingEffect || triggerFailures.length > 0;
  return (
    <details
      className="session-controls-disclosure"
      open={!!error || !runtimeAvailable || (openRecovery && recoveryRequiresInspection)}
    >
      <summary>Details</summary>
      {controls}
    </details>
  );
}
