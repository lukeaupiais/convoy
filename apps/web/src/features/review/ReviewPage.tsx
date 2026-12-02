import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command, owns, type RuntimeState } from '../../shared/api/runtime';
import { useSessionStream } from '../../shared/api/useSessionStream';
import { errorMessage } from '../../shared/lib/error';
import { workflowDecisionCapabilities, workflowDecisionLabel } from '../workflows';
import { agentChange } from './review-change';
import { ChangeMeta, ChangeSplit, FeedbackForm } from './ChangeView';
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

  return (
    <div className="review-page">
      <header className="review-head">
        <div>
          <h1>{change.title}</h1>
          <ChangeMeta change={change} />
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
          {decisions.requestChanges && (
            <button
              type="button"
              className="secondary"
              aria-expanded={requesting}
              disabled={deciding || !runtimeAvailable}
              onClick={() => setRequesting(true)}
            >
              {workflowDecisionLabel(node, 'changes_requested')}
            </button>
          )}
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
        </div>
      </header>
      {change.summary && (
        <section className="review-summary" aria-label="What the agent did">
          <h2>What the agent did</h2>
          <p>{change.summary}</p>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {decideInChat && (
        <p className="review-empty">
          This step needs more than a yes or no. Open the chat to decide it.
        </p>
      )}
      {requesting && flow && (
        <FeedbackForm
          busy={deciding}
          send={(feedback) => void decide({ instance: flow.instance, feedback })}
          cancel={() => setRequesting(false)}
        />
      )}
      {!session.workspace ? (
        <p className="review-empty">
          This chat has no workspace, so there are no changes to review.
        </p>
      ) : (
        <ChangeSplit change={change} />
      )}
    </div>
  );
}
