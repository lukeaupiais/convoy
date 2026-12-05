import { ExternalLink, Globe, X } from 'lucide-react';
import type { Session } from '../../shared/api/runtime';

/**
 * The browser the agent drives, beside the chat. It shows the page's latest
 * screenshot and follows along as the agent opens, clicks and types.
 */
export function BrowserPane({
  session,
  working,
  close,
}: {
  session: Pick<Session, 'id' | 'browser'>;
  working: boolean;
  close: () => void;
}) {
  const browser = session.browser;
  if (!browser) return null;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(browser.url);
  return (
    <aside className="browser-pane" aria-label="Agent browser">
      <div className="browser-pane-bar">
        <div className="browser-pane-address" title={browser.title || browser.url}>
          <Globe size={14} aria-hidden="true" />
          <span>{browser.url.replace(/^https?:\/\//, '')}</span>
        </div>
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
          onClick={close}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <div className="browser-pane-view">
        <img
          src={`/api/sessions/${encodeURIComponent(session.id)}/browser.jpg?n=${browser.frame}`}
          alt={browser.title ? `Browser showing ${browser.title}` : 'Browser page'}
        />
      </div>
      {working && (
        <p className="browser-pane-status" role="status">
          <span aria-hidden="true" /> Convoy is using the browser
        </p>
      )}
    </aside>
  );
}
