import { Check, LoaderCircle, MessageSquare, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RuntimeAction, RuntimeState, Session, Ticket } from '../../shared/api/runtime';
import { sessionRunWord } from '../../shared/lib/run-state';
import { toolName } from '../../shared/lib/tool-names';
import { RunWord } from '../../shared/ui/RunWord';
import { confirmCancelRun, workflowNeedsRecovery } from '../workflows';
import { relativeTime } from './ticket-activity';
import { RunBrowserPreview } from './RunBrowserPreview';
import { formatDuration, formatLogTime, runSteps, stepLog, type RunStepState } from './run-steps';

const icons: Record<RunStepState, React.ReactNode> = {
  done: <Check size={12} aria-label="Done" />,
  running: <LoaderCircle size={12} aria-label="Running" />,
  waiting: <b aria-label="Waiting for you">!</b>,
  failed: <X size={12} aria-label="Failed" />,
  todo: <span className="sr-only">Not started</span>,
};

const stateWords: Record<RunStepState, string> = {
  done: 'Done in',
  running: 'Running for',
  waiting: 'Waiting for you ·',
  failed: 'Failed after',
  todo: 'Not started',
};

const started = (age: string) => (age === 'now' ? 'started just now' : `started ${age} ago`);

/**
 * A ticket's run as GitHub Actions shows one: its steps down the left with their state and
 * duration, and the chosen step's log on the right. The step that is going now also shows what
 * it needs from you (`current`), so you answer it beside its log.
 */
export function TicketRunSteps({
  state,
  ticket,
  session,
  working,
  act,
  openReview,
  openChat,
  current,
}: {
  state: RuntimeState;
  ticket: Ticket;
  session: Session;
  working: boolean;
  act: (action: RuntimeAction, input?: object) => Promise<boolean>;
  openReview?: () => void;
  /** Opens the run's own chat, where its browser shows full size. */
  openChat?: () => void;
  /** The current step's output and the controls it needs, shown above its log. */
  current: React.ReactNode;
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
  const steps = runSteps(session, run?.startedAt, now, workflowNeedsRecovery(session));
  const currentId = flow.status === 'completed' ? undefined : flow.nodeId;
  const [chosen, setChosen] = useState<string>();
  const selected =
    steps.find((step) => step.id === chosen) ??
    steps.find((step) => step.id === currentId) ??
    steps.filter((step) => step.state !== 'todo').at(-1) ??
    steps[0];
  const runner = state.runners?.find((value) => value.id === session.runnerId)?.name;
  const log = selected ? stepLog(session, selected) : [];
  const isCurrent = selected?.id === currentId;

  return (
    <section className="ticket-run" aria-label="Run">
      <header>
        <strong>{session.workflow?.name ?? ticket.workflow?.name ?? 'Workflow'}</strong>
        <span>
          {[run?.startedAt && started(relativeTime(run.startedAt, now)), runner]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <RunWord word={sessionRunWord(session)} />
        {openReview && (
          <button type="button" className="secondary" onClick={openReview}>
            Review changes
          </button>
        )}
        {openChat && (
          <button type="button" className="secondary ticket-run-chat" onClick={openChat}>
            <MessageSquare size={14} aria-hidden="true" /> Open agent chat
          </button>
        )}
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
      <div className="ticket-run-body">
        <ol aria-label="Steps">
          {steps.map((step) => (
            <li key={step.id}>
              <button
                type="button"
                className={`ticket-run-step is-${step.state}`}
                aria-current={step.id === selected?.id ? 'step' : undefined}
                onClick={() => setChosen(step.id)}
              >
                <span className="ticket-run-step-icon">{icons[step.state]}</span>
                <span className="ticket-run-step-name">{step.name}</span>
                <span className="ticket-run-step-time">
                  {step.duration !== undefined && formatDuration(step.duration)}
                </span>
              </button>
            </li>
          ))}
        </ol>
        {selected && (
          <section className="ticket-run-pane" aria-label={selected.name}>
            {isCurrent ? (
              current
            ) : (
              <header>
                <h3>{selected.name}</h3>
                <span>
                  {stateWords[selected.state]}
                  {selected.duration !== undefined && ` ${formatDuration(selected.duration)}`}
                </span>
              </header>
            )}
            {isCurrent &&
              active &&
              session.browser &&
              session.pendingQuestion?.show !== 'browser' && (
                <RunBrowserPreview session={session} openChat={openChat} />
              )}
            {log.length > 0 ? (
              <ol className="ticket-run-log" aria-label={`${selected.name} log`}>
                {log.map((line, index) => (
                  <li key={index} className={`is-${line.kind}`}>
                    <time>{formatLogTime(line.offset)}</time>
                    <span>
                      {line.label && (
                        <b>{line.kind === 'note' ? line.label : toolName(line.label)} </b>
                      )}
                      {line.text}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              !isCurrent && (
                <p className="ticket-run-empty">
                  {selected.state === 'todo'
                    ? 'This step hasn’t started.'
                    : 'Nothing was recorded for this step.'}
                </p>
              )
            )}
          </section>
        )}
      </div>
    </section>
  );
}
