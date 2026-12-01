import { CheckCircle2, CircleSlash, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command, owns, type RuntimeState } from '../../shared/api/runtime';
import { useSessionStream } from '../../shared/api/useSessionStream';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';
import { agentChange, changeSize, type ReviewCheck } from './review-change';
import type { ReviewFile } from './review-diff';
import './review.css';

function CheckIcon({ check }: { check: ReviewCheck }) {
  if (check.state === 'passed') return <CheckCircle2 size={14} className="review-passed" />;
  if (check.state === 'failed') return <XCircle size={14} className="review-failed" />;
  return <CircleSlash size={14} />;
}

function FileDiff({ file }: { file: ReviewFile }) {
  return (
    <section className="review-diff" aria-label={`Changes to ${file.path}`}>
      <header>
        <code>{file.path}</code>
        <small>
          {file.untracked ? (
            'New file'
          ) : (
            <>
              <span className="review-passed">+{file.additions}</span>{' '}
              <span className="review-failed">−{file.deletions}</span>
            </>
          )}
        </small>
      </header>
      {file.untracked ? (
        <p className="review-empty">This file is new. Its contents aren’t shown yet.</p>
      ) : file.hunks.length ? (
        file.hunks.map((hunk, index) => (
          <div className="review-hunk" key={index}>
            <div className="review-hunk-header">{hunk.header}</div>
            {hunk.lines.map((line, lineIndex) => (
              <div className={`review-line review-${line.kind}`} key={lineIndex}>
                <span aria-hidden="true">{line.oldLine}</span>
                <span aria-hidden="true">{line.newLine}</span>
                <code>
                  {line.kind === 'add' ? '+' : line.kind === 'delete' ? '−' : ' '}
                  {line.text}
                </code>
              </div>
            ))}
          </div>
        ))
      ) : (
        <p className="review-empty">Only the file’s mode or name changed.</p>
      )}
    </section>
  );
}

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
  const { session } = useSessionStream(
    sessionId,
    state.sessions.find((value) => value.id === sessionId),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selectedPath, setSelectedPath] = useState('');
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
  // Look up the latest changes once when the page opens for this change.
  useEffect(() => {
    if (!session?.workspace || looked.current === sessionId) return;
    looked.current = sessionId;
    void refresh();
  });

  if (!session) return <p className="review-page review-empty">Loading the changes…</p>;
  const ticket = state.tickets.find((value) => value.id === session.activeTicketId);
  const change = agentChange(session, ticket?.title);
  const selected =
    change.files.find((file) => file.path === selectedPath) ?? change.files[0] ?? undefined;
  const { additions, deletions } = changeSize(change.files);
  const failed = change.checks.filter((check) => check.state === 'failed').length;
  const passed = change.checks.filter((check) => check.state === 'passed').length;

  return (
    <div className="review-page">
      <header className="review-head">
        <div>
          <h1>{change.title}</h1>
          <p className="review-meta">
            <span>{change.origin}</span>
            {change.branch && <code className="review-branch">{change.branch}</code>}
            {change.loaded && (
              <span>
                {countLabel(change.files.length, 'file')} ·{' '}
                <span className="review-passed">+{additions}</span>{' '}
                <span className="review-failed">−{deletions}</span>
              </span>
            )}
            {failed ? (
              <span className="review-failed">{countLabel(failed, 'check')} failed</span>
            ) : passed ? (
              <span className="review-passed">{countLabel(passed, 'check')} passed</span>
            ) : null}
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
      {error && <p role="alert">{error}</p>}
      {!session.workspace ? (
        <p className="review-empty">
          This chat has no workspace, so there are no changes to review.
        </p>
      ) : (
        <div className="review-split">
          <aside>
            <h2>Files</h2>
            {change.files.length ? (
              <ul className="review-files">
                {change.files.map((file) => (
                  <li key={file.path}>
                    <button
                      type="button"
                      aria-current={file === selected ? 'true' : undefined}
                      onClick={() => setSelectedPath(file.path)}
                    >
                      <code>{file.path}</code>
                      {file.untracked ? (
                        <small>New</small>
                      ) : (
                        <small>
                          <span className="review-passed">+{file.additions}</span>{' '}
                          <span className="review-failed">−{file.deletions}</span>
                        </small>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="review-empty">
                {change.loaded ? 'No changed files.' : 'Looking for changes…'}
              </p>
            )}
            <h2>Checks</h2>
            {change.checks.length ? (
              <ul className="review-checks">
                {change.checks.map((check, index) => (
                  <li key={index}>
                    <details className="disclosure">
                      <summary>
                        <CheckIcon check={check} />
                        <code>{check.name}</code>
                      </summary>
                      <small>{check.detail}</small>
                      {check.output && <pre>{check.output}</pre>}
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="review-empty">No checks run yet.</p>
            )}
          </aside>
          <div className="review-main">
            {selected ? (
              <FileDiff file={selected} />
            ) : (
              <p className="review-empty">
                {change.loaded ? 'No changes yet.' : 'Looking for changes…'}
              </p>
            )}
            {change.truncated && (
              <p className="review-empty">The changes were too long to show in full.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
