import { ArrowLeft, ArrowRight, ExternalLink, Globe, Hand, RotateCw, X } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type MouseEvent, type WheelEvent } from 'react';
import type { RuntimeCommandInputMap, Session } from '../api/runtime';
import { errorMessage } from '../lib/error';
import './browser-pane.css';

type Input = Omit<RuntimeCommandInputMap['browserInput'], 'sessionId'>;
type Action = 'closeBrowser' | 'controlBrowser' | 'browserInput';
const KEYS = new Set([
  'Enter',
  'Backspace',
  'Delete',
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/** Where a point on the shown screenshot falls on the page, 0 to 1 across, or nothing outside it. */
function pagePoint(event: MouseEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  const box = image.getBoundingClientRect();
  const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  const x = (event.clientX - box.left - (box.width - width) / 2) / width;
  const y = (event.clientY - box.top - (box.height - height) / 2) / height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : undefined;
}

/**
 * The browser the agent drives, beside its chat or in a run waiting for you. It shows the
 * page's latest screenshot and follows along as the agent works. You can take control to
 * click, type and scroll yourself; the agent waits until you give it back.
 */
export function BrowserPane({
  session,
  working,
  send,
}: {
  session: Pick<Session, 'id' | 'browser'>;
  working: boolean;
  /** Sends a browser command for this chat. */
  send: (action: Action, input?: object) => Promise<unknown>;
}) {
  const [error, setError] = useState('');
  const scrolled = useRef({ dy: 0, timer: 0 });
  // One at a time, so typed keys arrive in order.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const browser = session.browser;
  if (!browser) return null;
  const yours = browser.control === 'you';
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(browser.url);
  const act = (action: Action, input?: Input | { take: boolean }) => {
    setError('');
    queue.current = queue.current
      .then(() => send(action, input))
      .catch((caught) => setError(errorMessage(caught)));
  };
  const input = (value: Input) => act('browserInput', value);
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!yours || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.length === 1) input({ kind: 'type', text: event.key });
    else if (KEYS.has(event.key)) input({ kind: 'key', key: event.key });
    else return;
    event.preventDefault();
  };
  const wheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!yours) return;
    const pending = scrolled.current;
    pending.dy += event.deltaY;
    window.clearTimeout(pending.timer);
    pending.timer = window.setTimeout(() => {
      input({ kind: 'scroll', dy: Math.round(pending.dy) });
      pending.dy = 0;
    }, 150);
  };
  const busy = working && !yours;
  return (
    <aside className="browser-pane" aria-label="Agent browser">
      <div className="browser-pane-bar">
        <button
          type="button"
          className="browser-pane-button"
          aria-label="Back"
          title="Back"
          disabled={busy}
          onClick={() => input({ kind: 'back' })}
        >
          <ArrowLeft size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="browser-pane-button"
          aria-label="Forward"
          title="Forward"
          disabled={busy}
          onClick={() => input({ kind: 'forward' })}
        >
          <ArrowRight size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="browser-pane-button"
          aria-label="Reload"
          title="Reload"
          disabled={busy}
          onClick={() => input({ kind: 'reload' })}
        >
          <RotateCw size={15} aria-hidden="true" />
        </button>
        <div className="browser-pane-address" title={browser.title || browser.url}>
          <Globe size={14} aria-hidden="true" />
          <span>{browser.url.replace(/^https?:\/\//, '')}</span>
        </div>
        {!yours && (
          <button
            type="button"
            className="browser-pane-take"
            onClick={() => act('controlBrowser', { take: true })}
          >
            <Hand size={15} aria-hidden="true" /> Take control
          </button>
        )}
        {!local && (
          <a
            className="browser-pane-button"
            href={browser.url}
            target="_blank"
            rel="noreferrer noopener"
            aria-label="Open in new tab"
            title="Open in new tab"
          >
            <ExternalLink size={15} aria-hidden="true" />
          </a>
        )}
        <button
          type="button"
          className="browser-pane-button"
          aria-label="Close browser"
          title="Close"
          onClick={() => act('closeBrowser')}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <div
        className={`browser-pane-view${yours ? ' yours' : ''}`}
        tabIndex={yours ? 0 : -1}
        onKeyDown={key}
        onWheel={wheel}
      >
        <img
          src={`/api/sessions/${encodeURIComponent(session.id)}/browser.jpg?n=${browser.frame}`}
          alt={browser.title ? `Browser showing ${browser.title}` : 'Browser page'}
          draggable={false}
          onClick={(event) => {
            if (!yours) return;
            event.currentTarget.parentElement?.focus();
            const point = pagePoint(event);
            if (point) input({ kind: 'click', ...point });
          }}
        />
      </div>
      {error && (
        <p className="browser-pane-status error" role="alert">
          {error}
        </p>
      )}
      {yours ? (
        <p className="browser-pane-status yours" role="status">
          <Hand size={15} aria-hidden="true" /> You’re in control. Convoy waits.
          <button type="button" onClick={() => act('controlBrowser', { take: false })}>
            Give back
          </button>
        </p>
      ) : (
        working && (
          <p className="browser-pane-status" role="status">
            <span className="browser-pane-pulse" aria-hidden="true" /> Convoy is using the browser
          </p>
        )
      )}
    </aside>
  );
}
