import { useEffect, useRef, useState } from 'react';
import {
  command,
  owns,
  type RuntimeState,
  type Ticket,
  type RuntimeAction,
} from '../../shared/api/runtime';
import { SessionControls } from '../sessions';
import './ticket-execution.css';
import { WorkflowRecoveryNotice, WorkflowRunDetails } from '../workflows';
import { errorMessage } from '../../shared/lib/error';
import { assignmentStateLabel } from '../../shared/lib/assignment';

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
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const recoveryHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusRecovery) recoveryHeading.current?.focus();
  }, [focusRecovery, session?.id]);
  const busy =
    !!session &&
    ['running', 'queued', 'waiting_approval', 'waiting_question'].includes(session.status);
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
    </section>
  );
}
