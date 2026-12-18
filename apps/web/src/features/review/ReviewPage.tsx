import {
  CheckCircle2,
  Circle,
  FileDiff,
  GitPullRequest,
  MessageSquare,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command, owns, type RuntimeState } from '../../shared/api/runtime';
import { useSessionStream } from '../../shared/api/useSessionStream';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';
import { workflowDecisionCapabilities, workflowDecisionLabel } from '../workflows';
import { agentChange, changeSize } from './review-change';
import { askState, ProofView, rerunCurrent, rerunLine } from './ProofView';
import { ChangeSplit, FeedbackForm } from './ChangeView';
import './review.css';

/** One change on its own page: what changed, file by file, and the checks run on it. */
export function ReviewPage({
  state,
  sessionId,
  runtimeAvailable,
  openChat,
}: {
  state: RuntimeState;
  sessionId: string;
  runtimeAvailable: boolean;
  openChat: (conversationId: string) => void;
}) {
  // The page waits for the session's own stream: the app-wide snapshot can hold only a summary
  // of it, without its checks or messages.
  const { session } = useSessionStream(sessionId);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [deciding, setDeciding] = useState(false);
  // Whether the reviewer is saying what should change.
  const [requesting, setRequesting] = useState(false);
  const [feedbackDraft, setFeedbackDraft] = useState('');
  const [tab, setTab] = useState<'conversation' | 'files'>('conversation');
  const looked = useRef('');

  async function refresh() {
    if (!session?.workspace || refreshing || !runtimeAvailable) return;
    setRefreshing(true);
    setError('');
    try {
      if (!owns(session)) await command('claim', { sessionId, label: 'Review' });
      await command('diff', { sessionId });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRefreshing(false);
    }
  }
  async function decide(input: { instance: string; feedback?: string }) {
    if (!session || deciding || !runtimeAvailable) return;
    setDeciding(true);
    setError('');
    try {
      if (!owns(session)) await command('claim', { sessionId, label: 'Review' });
      if (input.feedback === undefined)
        await command('approveGate', { sessionId, instance: input.instance });
      else
        await command('requestChanges', {
          sessionId,
          instance: input.instance,
          feedback: input.feedback,
        });
      setRequesting(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDeciding(false);
    }
  }
  async function confirmAsk(number: number) {
    if (deciding || !runtimeAvailable) return;
    setDeciding(true);
    setError('');
    try {
      if (!owns(session)) await command('claim', { sessionId, label: 'Review' });
      await command('confirmProofAsk', { sessionId, ask: number });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDeciding(false);
    }
  }
  // Look up the latest changes once when the page opens for this change.
  useEffect(() => {
    if (!session?.workspace || looked.current === sessionId) return;
    looked.current = sessionId;
    void refresh();
  });

  if (!session) return <p className="review-page review-empty">Loading the changes…</p>;
  const ticket = state.tickets.find((value) => value.id === session.activeTicketId);
  const change = agentChange(session, ticket?.title);
  // A workflow step waiting on this review is decided here, unless it asks for a form or a
  // submitted document, which the chat shows.
  const flow = session.flow?.status === 'waiting_gate' ? session.flow : undefined;
  const node = session.workflow?.nodes.find((value) => value.id === flow?.nodeId);
  const decideInChat =
    !!flow && ((!!node?.humanTask && !node.legacyHumanTask) || !!flow.decisionSubmissionRef);
  const decisions =
    flow && !decideInChat
      ? workflowDecisionCapabilities(flow.nodeId ?? '', session.workflow?.edges ?? [])
      : { approve: false, requestChanges: false };

  const agent = ticket?.assignee?.kind === 'agent' ? ticket.assignee.name : 'The agent';
  const { additions, deletions } = changeSize(change.files);
  const asks = session.proof?.asks ?? [];
  const proven = asks.filter((ask) => askState(ask, session.review?.digest) === 'proven').length;
  const failed = change.checks.filter((check) => check.state === 'failed').length;
  const passed = change.checks.filter((check) => check.state === 'passed').length;
  const checksLine = [
    asks.length ? `Proof ${proven} of ${asks.length}` : '',
    rerunLine(session.proof?.rerun, session.review?.digest),
    failed
      ? `${countLabel(failed, 'check')} failed`
      : passed
        ? `${countLabel(passed, 'check')} passed`
        : '',
  ].filter(Boolean);
  const rerun = session.proof?.rerun;
  const rerunFailed =
    rerunCurrent(rerun, session.review?.digest) &&
    !!rerun &&
    (!!rerun.error ||
      (!!rerun.install && rerun.install.code !== 0) ||
      rerun.commands.some((value) => value.code !== 0));
  const allGood = !failed && !rerunFailed && (!asks.length || proven === asks.length);

  return (
    <div className="review-page review-pr">
      <header className="review-pr-head">
        <div>
          <h1>
            {change.title} {ticket && <span>CVY-{ticket.id}</span>}
          </h1>
          <p className="review-pr-sub">
            <span className="review-state">
              <GitPullRequest size={14} aria-hidden="true" />
              Open
            </span>
            <strong>{agent}</strong> wants to merge
            {change.branch && <code className="review-branch">{change.branch}</code>}
          </p>
        </div>
        <div className="review-actions">
          <button
            type="button"
            className="secondary"
            disabled={refreshing || !runtimeAvailable || !session.workspace}
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} className={refreshing ? 'is-spinning' : ''} aria-hidden="true" />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => openChat(session.conversationId ?? session.id)}
          >
            Open chat
          </button>
        </div>
      </header>
      <nav className="review-tabs" aria-label="Review">
        <button
          type="button"
          aria-current={tab === 'conversation' ? 'page' : undefined}
          onClick={() => setTab('conversation')}
        >
          <MessageSquare size={15} aria-hidden="true" /> Conversation
        </button>
        <button
          type="button"
          aria-current={tab === 'files' ? 'page' : undefined}
          onClick={() => setTab('files')}
        >
          <FileDiff size={15} aria-hidden="true" /> Files changed{' '}
          <small>{change.files.length}</small>
        </button>
        {change.loaded && (
          <span className="review-size">
            <span className="review-passed">+{additions}</span>{' '}
            <span className="review-failed">−{deletions}</span>
          </span>
        )}
      </nav>
      {error && <p role="alert">{error}</p>}
      {tab === 'files' ? (
        !session.workspace ? (
          <p className="review-empty">
            This chat has no workspace, so there are no changes to review.
          </p>
        ) : (
          <ChangeSplit change={change} proof={session?.proof} />
        )
      ) : (
        <div className="review-conversation">
          <div className="review-timeline">
            <article className="review-box">
              <header>
                <strong>{agent}</strong>{' '}
                {ticket ? `opened this from ticket CVY-${ticket.id}` : 'made this change'}
              </header>
              <div className="review-box-body">
                <p className="review-description">{change.summary ?? 'No description.'}</p>
                {asks.length > 0 && (
                  <ProofView
                    sessionId={session.id}
                    asks={asks}
                    rerun={rerun}
                    agentWrote={session.proof?.source === 'agent'}
                    reviewDigest={session.review?.digest}
                    busy={deciding || !runtimeAvailable}
                    confirm={(number) => void confirmAsk(number)}
                    askForTest={
                      decisions.requestChanges
                        ? (ask) => {
                            setFeedbackDraft(`Add a test that proves: ${ask.text}`);
                            setRequesting(true);
                          }
                        : undefined
                    }
                  />
                )}
              </div>
            </article>
            <article className="review-box review-merge">
              <div className="review-merge-row">
                {allGood ? (
                  <CheckCircle2 size={18} className="review-passed" aria-hidden="true" />
                ) : failed || rerunFailed ? (
                  <XCircle size={18} className="review-failed" aria-hidden="true" />
                ) : (
                  <Circle size={18} className="proof-open" aria-hidden="true" />
                )}
                <div>
                  <strong>
                    {failed || rerunFailed
                      ? 'Some checks failed'
                      : asks.length && proven < asks.length
                        ? `${asks.length - proven} of ${asks.length} asks need a person`
                        : 'All checks have passed'}
                  </strong>
                  {checksLine.length > 0 && <small>{checksLine.join(' · ')}</small>}
                </div>
              </div>
              {decideInChat && (
                <p className="review-empty">
                  This step needs more than a yes or no. Open the chat to decide it.
                </p>
              )}
              {requesting && flow && (
                <FeedbackForm
                  key={feedbackDraft}
                  initial={feedbackDraft}
                  busy={deciding}
                  send={(feedback) => void decide({ instance: flow.instance, feedback })}
                  cancel={() => setRequesting(false)}
                />
              )}
              {(decisions.approve || decisions.requestChanges) && !requesting && (
                <div className="review-merge-actions">
                  {decisions.approve && (
                    <button
                      type="button"
                      className="primary"
                      disabled={deciding || !runtimeAvailable}
                      onClick={() => void decide({ instance: flow!.instance })}
                    >
                      {workflowDecisionLabel(node, 'approved')}
                    </button>
                  )}
                  {decisions.requestChanges && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={deciding || !runtimeAvailable}
                      onClick={() => {
                        setFeedbackDraft('');
                        setRequesting(true);
                      }}
                    >
                      {workflowDecisionLabel(node, 'changes_requested')}
                    </button>
                  )}
                </div>
              )}
            </article>
          </div>
          <aside className="review-side">
            {ticket && (
              <section>
                <h2>Ticket</h2>
                <p>
                  CVY-{ticket.id} · {ticket.title}
                </p>
              </section>
            )}
            <section>
              <h2>Agent</h2>
              <p>
                {[agent === 'The agent' ? '' : agent, session.model].filter(Boolean).join(' on ') ||
                  'Unknown'}
              </p>
            </section>
            {change.origin && (
              <section>
                <h2>Workflow</h2>
                <p>{change.origin}</p>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
