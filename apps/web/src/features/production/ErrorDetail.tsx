import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  command,
  type ProductionErrorDetail,
  type ProductionStackFrame,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { formatDateTime } from '../../shared/lib/time';
import { ago } from './production';

function Frame({ frame }: { frame: ProductionStackFrame }) {
  return (
    <div className="production-frame">
      <div className="production-frame-head">
        <code>
          <b>{frame.file}</b>
          {frame.function && ` in ${frame.function}`}
          {frame.line !== undefined && ` at line ${frame.line}`}
        </code>
        {frame.inApp && <span>In app</span>}
      </div>
      {frame.inApp && frame.context.length > 0 && (
        <pre>
          {frame.context.map((line) => (
            <div key={line.line} className={line.line === frame.line ? 'is-hit' : undefined}>
              <span>{line.line}</span>
              {line.code}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

/** One error: the stack trace first, logs and tags on demand, and Create ticket. */
export function ErrorDetail({
  projectId,
  errorId,
  back,
  openTicket,
  runtimeAvailable,
}: {
  projectId: string;
  errorId: string;
  back: () => void;
  openTicket: (id: number) => void;
  runtimeAvailable: boolean;
}) {
  const [error, setError] = useState<ProductionErrorDetail>();
  const [failure, setFailure] = useState('');
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    let current = true;
    command('productionError', { projectId, issueId: errorId })
      .then((value) => current && setError(value.result))
      .catch((e) => current && setFailure(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [projectId, errorId]);
  async function createTicket() {
    setCreating(true);
    setFailure('');
    try {
      const ticket = (await command('createTicketFromError', { projectId, issueId: errorId }))
        .result;
      setError((value) => value && { ...value, ticketId: ticket.id });
      openTicket(ticket.id);
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setCreating(false);
    }
  }
  const exception = error?.event.exceptions[0];
  const inApp = exception?.frames.filter((frame) => frame.inApp) ?? [];
  const other = exception?.frames.filter((frame) => !frame.inApp) ?? [];
  return (
    <article className="production-detail">
      <header>
        <button type="button" className="production-back" onClick={back}>
          <ArrowLeft size={15} /> Errors
        </button>
        {error && (
          <div className="production-actions">
            {error.url && (
              <button
                type="button"
                className="secondary"
                onClick={() => window.open(error.url, '_blank', 'noopener')}
              >
                Open in {error.source}
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            )}
            {error.ticketId !== undefined ? (
              <button
                type="button"
                className="secondary"
                onClick={() => openTicket(error.ticketId!)}
              >
                Open CVY-{error.ticketId}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={creating || !runtimeAvailable}
                onClick={() => void createTicket()}
              >
                {creating ? 'Creating…' : 'Create ticket'}
              </button>
            )}
          </div>
        )}
      </header>
      {failure && <p role="alert">{failure}</p>}
      {!error && !failure && <p role="status">Loading error…</p>}
      {error && (
        <>
          <h1>{error.title}</h1>
          <code className="production-culprit">{error.culprit}</code>
          <dl className="production-summary">
            <div>
              <dt>events</dt>
              <dd>{error.events}</dd>
            </div>
            <div>
              <dt>users</dt>
              <dd>{error.users}</dd>
            </div>
            <div>
              <dt>last seen</dt>
              <dd>{ago(error.lastSeen, Date.now())}</dd>
            </div>
            <div>
              <dt>first seen{error.firstRelease && `, in release ${error.firstRelease}`}</dt>
              <dd>{formatDateTime(error.firstSeen)}</dd>
            </div>
            {error.event.environment && (
              <div>
                <dt>environment</dt>
                <dd>{error.event.environment}</dd>
              </div>
            )}
          </dl>
          <h2>Stack trace</h2>
          {exception ? (
            <>
              <p className="production-exception">
                <b>{exception.type}</b>: {exception.value}
              </p>
              {inApp.map((frame, index) => (
                <Frame key={`app-${index}`} frame={frame} />
              ))}
              {other.length > 0 && (
                <details className="production-frame">
                  <summary>
                    {other.length} more {other.length === 1 ? 'frame' : 'frames'} outside the app
                  </summary>
                  {other.map((frame, index) => (
                    <Frame key={`lib-${index}`} frame={frame} />
                  ))}
                </details>
              )}
            </>
          ) : (
            <p className="field-hint">The latest event has no stack trace.</p>
          )}
          {error.event.breadcrumbs.length > 0 && (
            <details className="production-section">
              <summary>Logs before the error</summary>
              <ol className="production-logs">
                {error.event.breadcrumbs.map((crumb, index) => (
                  <li key={index} className={crumb.level === 'error' ? 'is-error' : undefined}>
                    <time>{formatDateTime(crumb.timestamp)}</time>
                    <span>{crumb.category || crumb.level}</span>
                    <span>{crumb.message}</span>
                  </li>
                ))}
              </ol>
            </details>
          )}
          {error.event.tags.length > 0 && (
            <details className="production-section">
              <summary>Tags</summary>
              <dl className="production-tags">
                {error.event.tags.map((tag) => (
                  <div key={tag.key}>
                    <dt>{tag.key}</dt>
                    <dd>{tag.value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </>
      )}
    </article>
  );
}
