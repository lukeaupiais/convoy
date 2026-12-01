import { useState } from 'react';
import { useRuntime, type RuntimeState } from '../../shared/api/runtime';
import { formatDateTime } from '../../shared/lib/time';
import { attentionItems, type AttentionTarget } from './attention';
import { inboxAction, inboxCategory, inboxDetail, inboxFilters, type InboxCategory } from './inbox';
import './inbox.css';

/** Attention items for the Inbox and its sidebar count; pages without attention data load it separately. */
export function useInbox(state: RuntimeState | null, failed: boolean, loadGlobal: boolean) {
  const global = useRuntime(undefined, 'attention', loadGlobal);
  const current = loadGlobal ? global.state : state;
  return {
    items: current ? attentionItems(current) : [],
    loading: !current,
    disconnected: loadGlobal ? !!global.error : failed,
  };
}

export function InboxPage({
  inbox,
  open,
}: {
  inbox: ReturnType<typeof useInbox>;
  open: (target: AttentionTarget) => void;
}) {
  const [filter, setFilter] = useState<InboxCategory | 'all'>('all');
  const items = inbox.items.map((item) => ({ ...item, category: inboxCategory(item.status) }));
  const shown = items.filter((item) => filter === 'all' || item.category === filter);
  return (
    <section className="inbox-page" aria-label="Inbox">
      <header>
        <h1>Inbox</h1>
        <div className="inbox-filters" role="group" aria-label="Filter the Inbox">
          {[{ category: 'all' as const, label: 'All' }, ...inboxFilters].map(
            ({ category, label }) => (
              <button
                key={category}
                type="button"
                aria-pressed={filter === category}
                onClick={() => setFilter(category)}
              >
                {label}{' '}
                <span>
                  {category === 'all'
                    ? items.length
                    : items.filter((item) => item.category === category).length}
                </span>
              </button>
            ),
          )}
        </div>
      </header>
      {/* When Convoy can't be reached, the connection notice above the page says so. */}
      {inbox.disconnected ? null : inbox.loading ? (
        <p role="status">Loading…</p>
      ) : (
        !shown.length && <p>Nothing needs you right now.</p>
      )}
      {!!shown.length && (
        <ul>
          {shown.map((item) => (
            <li key={item.id} className={`inbox-${item.category}`}>
              <button type="button" onClick={() => open(item.target)}>
                <span className="inbox-dot" aria-hidden="true" />
                <span className="inbox-text">
                  <strong>{item.title}</strong>
                  <small>
                    {inboxDetail(item.status, item.reason)}
                    {item.at && (
                      <>
                        {' · '}
                        <time dateTime={item.at}>{formatDateTime(item.at)}</time>
                      </>
                    )}
                  </small>
                </span>
                <span className="inbox-action">{inboxAction[item.category]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
