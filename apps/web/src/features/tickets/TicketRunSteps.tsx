import { Check, LoaderCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RuntimeAction, RuntimeState, Session, Ticket } from '../../shared/api/runtime';
import { toolName } from '../../shared/lib/tool-names';
import { confirmCancelRun } from '../workflows';
import { relativeTime } from './ticket-activity';
import { formatDuration, runSteps, type RunStepState } from './run-steps';

const icons: Record<RunStepState, React.ReactNode> = {
  done: <Check size={12} aria-label="Done" />,
  running: <LoaderCircle size={12} aria-label="Running" />,
  waiting: <b aria-label="Waiting for you">!</b>,
  failed: <X size={12} aria-label="Failed" />,
  todo: <span className="sr-only">Not started</span>,
};

const started = (age: string) => (age === 'now' ? 'started just now' : `started ${age} ago`);

/** The file or command a waiting tool call would touch, for its one-line description. */
function pendingTarget(args: unknown) {
  if (!args || typeof args !== 'object') return '';
  const value = args as Record<string, unknown>;
  return String(value.path ?? value.command ?? '');
}

/**
 * A ticket's run as a CI run shows its jobs: each step with its state and duration. The step
 * waiting on you opens in place with what it needs and the buttons to answer it.
 */
export function TicketRunSteps({
  state,
  ticket,
  session,
  working,
  act,
  openDetails,
  openReview,
}: {
  state: RuntimeState;
  ticket: Ticket;
  session: Session;
  working: boolean;
  act: (action: RuntimeAction, input?: object) => Promise<boolean>;
  /** Show the run's full details: the step's output, questions and change requests. */
  openDetails: () => void;
  openReview?: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  const flow = session.flow!;
  const active = !['completed', 'cancelled', 'failed'].includes(flow.status);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const run = state.workflowRuns?.find((value) => value.id === flow.id);
  const steps = runSteps(session, run?.startedAt, now);
  const runner = state.runners?.find((value) => value.id === session.runnerId)?.name;
  const instance = flow.instance;
  const pending = session.pending;
  const summary = flow.lastSubmission?.summary;

  function needs() {
    if (pending)
      return (
        <>
          <p>
            Allow {toolName(pending.tool).toLowerCase()}
            {pendingTarget(pending.args) && <code>{pendingTarget(pending.args)}</code>}
          </p>
          <div className="ticket-run-step-actions">
            <button
              type="button"
              className="primary"
              disabled={working}
              onClick={() => void act('decide', { approvalId: pending.id, allow: true })}
            >
              Allow once
            </button>
            <button
              type="button"
              className="secondary"
              disabled={working}
              onClick={() => void act('decide', { approvalId: pending.id, allow: false })}
            >
              Deny
            </button>
            <button type="button" className="ticket-text-action" onClick={openDetails}>
              Details
            </button>
          </div>
        </>
      );
    if (session.pendingQuestion)
      return (
        <>
          <p>{session.pendingQuestion.question}</p>
          <div className="ticket-run-step-actions">
            <button type="button" className="primary" onClick={openDetails}>
              Answer
            </button>
          </div>
        </>
      );
    return (
      <>
        {summary && <p>{summary}</p>}
        <div className="ticket-run-step-actions">
          <button
            type="button"
            className="primary"
            disabled={working}
            onClick={() => void act('approveGate', { instance })}
          >
            Approve
          </button>
          <button type="button" className="secondary" disabled={working} onClick={openDetails}>
            Request changes
          </button>
          {openReview && (
            <button type="button" className="ticket-text-action" onClick={openReview}>
              Review changes
            </button>
          )}
        </div>
      </>
    );
  }

  return (
    <section className="ticket-run" aria-label="Run">
      <header>
        <strong>{session.workflow?.name ?? ticket.workflow?.name ?? 'Workflow'}</strong>
        <span>
          {[run?.startedAt && started(relativeTime(run.startedAt, now)), runner]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <button type="button" className="ticket-text-action" onClick={openDetails}>
          Details
        </button>
        {active && (
          <button
            type="button"
            className="secondary"
            disabled={working}
            onClick={async () => {
              if (await confirmCancelRun()) await act('cancelWorkflow');
            }}
          >
            Stop
          </button>
        )}
      </header>
      <ol>
        {steps.map((step) => (
          <li key={step.id} className={`ticket-run-step is-${step.state}`}>
            <span className="ticket-run-step-icon">{icons[step.state]}</span>
            <span className="ticket-run-step-name">{step.name}</span>
            <span className="ticket-run-step-time">
              {step.state === 'waiting' ? 'Waiting for you · ' : ''}
              {step.duration !== undefined && formatDuration(step.duration)}
            </span>
            {step.state === 'waiting' && <div className="ticket-run-step-needs">{needs()}</div>}
            {step.state === 'failed' && active && (
              <div className="ticket-run-step-needs">
                <div className="ticket-run-step-actions">
                  <button type="button" className="primary" onClick={openDetails}>
                    Recover run
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
