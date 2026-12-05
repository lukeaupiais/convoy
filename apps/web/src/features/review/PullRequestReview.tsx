import { ArrowUpRight, GitMerge, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command, type RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { ChangeMeta, ChangeSplit, FeedbackForm } from './ChangeView';
import { FixCiStrip, useFixCi } from './FixCi';
import { pullRequestChange, reviewStates } from './review-change';

/** A linked GitHub pull request on the review page. Reviews are posted to GitHub. */
export function PullRequestReview({
  state,
  linkId,
  runtimeAvailable,
  openChat,
}: {
  state: RuntimeState;
  linkId: string;
  runtimeAvailable: boolean;
  openChat?: (conversationId: string) => void;
}) {
  const pull = state.pullRequests?.find((value) => value.id === linkId);
  const fixCi = useFixCi(state, pull);
  // The diff and the head it was read at; a review is posted against that head.
  const [loaded, setLoaded] = useState<{ diff: string; headSha: string }>();
  const [refreshing, setRefreshing] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const looked = useRef('');

  async function refresh() {
    if (refreshing || !runtimeAvailable) return;
    setRefreshing(true);
    setError('');
    try {
      const response = await command('pullRequestDiff', { id: linkId });
      setLoaded({ diff: response.result.diff, headSha: response.result.headSha });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRefreshing(false);
    }
  }
  async function review(decision: 'approve' | 'requestChanges', body?: string) {
    if (!loaded || deciding || !runtimeAvailable) return;
    setDeciding(true);
    setError('');
    setMessage('');
    try {
      await command('reviewPullRequest', {
        id: linkId,
        decision,
        headSha: loaded.headSha,
        ...(body ? { body } : {}),
      });
      setRequesting(false);
      setMessage(decision === 'approve' ? 'Approved on GitHub.' : 'Changes requested on GitHub.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDeciding(false);
    }
  }
  // Read the diff once when the page opens for this pull request.
  useEffect(() => {
    if (!pull || !runtimeAvailable || looked.current === linkId) return;
    looked.current = linkId;
    void refresh();
  });

  if (!pull)
    return (
      <p className="review-page review-empty">
        This pull request isn’t linked to a ticket you can see.
      </p>
    );
  const change = pullRequestChange(pull, loaded?.diff);
  const open = pull.state === 'open';
  const canReview = open && !!loaded && !deciding && runtimeAvailable;
  return (
    <div className="review-page">
      <header className="review-head">
        <div>
          <h1>{change.title}</h1>
          <ChangeMeta change={change}>
            {reviewStates(pull).map((value) => (
              <span key={value}>{value}</span>
            ))}
          </ChangeMeta>
        </div>
        <div className="review-actions">
          <button
            type="button"
            className="secondary"
            disabled={refreshing || !runtimeAvailable}
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} className={refreshing ? 'is-spinning' : ''} aria-hidden="true" />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => window.open(pull.url, '_blank', 'noopener')}
          >
            Open on GitHub
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
          {open && (
            <>
              {!pull.autoMerge && (
                <button
                  type="button"
                  className="secondary"
                  disabled={fixCi.busy || !runtimeAvailable}
                  onClick={() => void fixCi.set(true)}
                >
                  <GitMerge size={14} aria-hidden="true" />
                  Fix CI and merge
                </button>
              )}
              <button
                type="button"
                className="secondary"
                aria-expanded={requesting}
                disabled={!canReview}
                onClick={() => setRequesting(true)}
              >
                Request changes
              </button>
              <button
                type="button"
                className="primary"
                disabled={!canReview}
                onClick={() => void review('approve')}
              >
                Approve
              </button>
            </>
          )}
        </div>
      </header>
      <FixCiStrip
        pull={pull}
        busy={fixCi.busy || !runtimeAvailable}
        set={(on) => void fixCi.set(on)}
        openChat={openChat}
      />
      {fixCi.error && <p role="alert">{fixCi.error}</p>}
      {change.summary && (
        <section className="review-summary" aria-label="Description">
          <h2>Description</h2>
          <p>{change.summary}</p>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {!open && (
        <p className="review-empty">
          This pull request is {pull.state === 'merged' ? 'merged' : 'closed'}, so there is nothing
          left to review.
        </p>
      )}
      {requesting && (
        <FeedbackForm
          busy={deciding}
          send={(feedback) => void review('requestChanges', feedback)}
          cancel={() => setRequesting(false)}
        />
      )}
      <ChangeSplit change={change} />
      {open && (
        <p className="review-note">
          Approve and Request changes post your review to GitHub. Fix CI and merge has an agent fix
          failed checks on {pull.branch}, then squash-merges once every check passes.
        </p>
      )}
    </div>
  );
}
