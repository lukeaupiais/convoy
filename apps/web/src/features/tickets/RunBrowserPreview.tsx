import { MessageSquare } from 'lucide-react';
import type { Session } from '../../shared/api/runtime';

/**
 * A small live picture of the page the run's agent is using, on its running step. It follows
 * the agent's screenshots; the run's chat shows the same browser full size, where you can take
 * control.
 */
export function RunBrowserPreview({
  session,
  openChat,
}: {
  session: Pick<Session, 'id' | 'browser'>;
  openChat?: () => void;
}) {
  const browser = session.browser;
  if (!browser) return null;
  const yours = browser.control === 'you';
  return (
    <section className="run-browser-preview" aria-label="What the agent sees">
      <img
        src={`/api/sessions/${encodeURIComponent(session.id)}/browser.jpg?n=${browser.frame}`}
        alt={`The agent's browser showing ${browser.title || browser.url}`}
        onClick={openChat}
      />
      <div>
        <strong>
          <span className="run-browser-live" aria-hidden="true" />
          {yours ? 'You have the browser' : 'What the agent sees'}
        </strong>
        <span className="run-browser-url" title={browser.url}>
          {browser.url}
        </span>
        <span>
          {yours
            ? 'You have control. Give it back from the chat.'
            : 'Live. Updates as the agent clicks and types.'}
        </span>
        {openChat && (
          <button type="button" className="secondary" onClick={openChat}>
            <MessageSquare size={14} aria-hidden="true" /> Watch in agent chat
          </button>
        )}
      </div>
    </section>
  );
}
