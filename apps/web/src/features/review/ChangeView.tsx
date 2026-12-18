import { CheckCircle2, CircleSlash, XCircle } from 'lucide-react';
import { useState } from 'react';
import { countLabel } from '../../shared/lib/number';
import { changeSize, type ReviewChange, type ReviewCheck } from './review-change';
import type { ReviewFile } from './review-diff';

function CheckIcon({ check }: { check: ReviewCheck }) {
  if (check.state === 'passed') return <CheckCircle2 size={14} className="review-passed" />;
  if (check.state === 'failed') return <XCircle size={14} className="review-failed" />;
  return <CircleSlash size={14} />;
}

const viewedKey = (file: ReviewFile) => `${file.path}:${file.additions}:${file.deletions}`;

function FileDiff({
  file,
  viewed,
  setViewed,
}: {
  file: ReviewFile;
  viewed: boolean;
  setViewed: (viewed: boolean) => void;
}) {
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
        <label className="review-viewed">
          <input
            type="checkbox"
            checked={viewed}
            onChange={(event) => setViewed(event.target.checked)}
          />
          Viewed
        </label>
      </header>
      {file.untracked ? (
        <p className="review-empty">This new file is too large to show here.</p>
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

/** The size of a change and how its checks went, for the line under its title. */
export function ChangeMeta({
  change,
  children,
}: {
  change: ReviewChange;
  children?: React.ReactNode;
}) {
  const { additions, deletions } = changeSize(change.files);
  const failed = change.checks.filter((check) => check.state === 'failed').length;
  const passed = change.checks.filter((check) => check.state === 'passed').length;
  return (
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
      {children}
    </p>
  );
}

/** What the change needs before it is approved: say what should change, then send it. */
export function FeedbackForm({
  busy,
  send,
  cancel,
  initial = '',
}: {
  busy: boolean;
  send: (feedback: string) => void;
  cancel: () => void;
  /** Text to start from, such as the test to ask for. */
  initial?: string;
}) {
  const [feedback, setFeedback] = useState(initial);
  return (
    <form
      className="review-feedback"
      onSubmit={(event) => {
        event.preventDefault();
        if (feedback.trim()) send(feedback.trim());
      }}
    >
      <label>
        What should change?
        <textarea
          autoFocus
          rows={3}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
        />
      </label>
      <div>
        <button className="primary" disabled={busy || !feedback.trim()}>
          Send changes
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Files and checks beside the selected file's diff. */
export function ChangeSplit({ change }: { change: ReviewChange }) {
  const [selectedPath, setSelectedPath] = useState('');
  // Files marked as viewed, by path and size, so a file that changes again needs another look.
  const [viewed, setViewed] = useState<Set<string>>(() => new Set());
  const selected =
    change.files.find((file) => file.path === selectedPath) ?? change.files[0] ?? undefined;
  return (
    <div className="review-split">
      <aside>
        <h2>Files</h2>
        {change.files.length ? (
          <ul className="review-files">
            {change.files.map((file) => (
              <li key={file.path}>
                <button
                  type="button"
                  className={viewed.has(viewedKey(file)) ? 'is-viewed' : undefined}
                  aria-current={file === selected ? 'true' : undefined}
                  title={file.path}
                  onClick={() => setSelectedPath(file.path)}
                >
                  <span className="review-file-path">
                    <code>{file.path.split('/').pop()}</code>
                    {file.path.includes('/') && (
                      <span className="review-file-dir">
                        {file.path.slice(0, file.path.lastIndexOf('/'))}
                      </span>
                    )}
                  </span>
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
                {!check.output ? (
                  check.url ? (
                    <a
                      className="review-check-row"
                      href={check.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <CheckIcon check={check} />
                      <code>{check.name}</code>
                      <small>{check.detail}</small>
                    </a>
                  ) : (
                    <div className="review-check-row">
                      <CheckIcon check={check} />
                      <code>{check.name}</code>
                      <small>{check.detail}</small>
                    </div>
                  )
                ) : (
                  <details className="disclosure">
                    <summary>
                      <CheckIcon check={check} />
                      <code>{check.name}</code>
                    </summary>
                    <small>{check.detail}</small>
                    {check.output && <pre>{check.output}</pre>}
                  </details>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="review-empty">No checks run yet.</p>
        )}
      </aside>
      <div className="review-main">
        {selected ? (
          <FileDiff
            file={selected}
            viewed={viewed.has(viewedKey(selected))}
            setViewed={(value) =>
              setViewed((current) => {
                const next = new Set(current);
                if (value) next.add(viewedKey(selected));
                else next.delete(viewedKey(selected));
                return next;
              })
            }
          />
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
  );
}
