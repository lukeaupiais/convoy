import { useState } from 'react';
import {
  command,
  useRuntime,
  type RuntimeAction,
  type RuntimeState,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { formatDateTime } from '../../shared/lib/time';
import { attentionItems, type AttentionItem, type AttentionTarget } from './attention';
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
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Mentions marked done leave at once, before the next snapshot confirms it.
  const [done, setDone] = useState<string[]>([]);
  const items = inbox.items
    .filter((item) => !item.mentionId || !done.includes(item.mentionId))
    .map((item) => ({ ...item, category: inboxCategory(item.status) }));
  const shown = items.filter((item) => filter === 'all' || item.category === filter);

  /** Answer a row in place: take control of its run, then allow, deny or approve. */
  async function answer(item: AttentionItem, action: RuntimeAction, input: object) {
    const sessionId = item.answer!.sessionId;
    setBusy(item.id);
    setErrors(({ [item.id]: _, ...rest }) => rest);
    try {
      await command('claim', { sessionId, label: 'Inbox' });
      await command(action, { sessionId, ...input });
    } catch (caught) {
      setErrors((current) => ({ ...current, [item.id]: errorMessage(caught) }));
    } finally {
      setBusy('');
    }
  }
  /** Mark a mention done; it comes back if that fails. */
  async function dismiss(item: AttentionItem) {
    const id = item.mentionId!;
    setDone((current) => [...current, id]);
    try {
      await command('dismissMention', { id });
    } catch (caught) {
      setDone((current) => current.filter((value) => value !== id));
      setErrors((current) => ({ ...current, [item.id]: errorMessage(caught) }));
    }
  }
  /** Opening a mention reads it, so it leaves the Inbox too. */
  function openItem(item: AttentionItem) {
    if (item.mentionId) void dismiss(item);
    open(item.target);
  }
  function actions(item: AttentionItem & { category: InboxCategory }) {
    if (item.mentionId)
      return (
        <button type="button" className="secondary" onClick={() => void dismiss(item)}>
          Done
        </button>
      );
    const quick = item.answer;
    const disabled = busy === item.id;
    if (quick?.approvalId)
      return (
        <>
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() =>
              void answer(item, 'decide', { approvalId: quick.approvalId, allow: true })
            }
          >
            Allow
          </button>
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() =>
              void answer(item, 'decide', { approvalId: quick.approvalId, allow: false })
            }
          >
            Deny
          </button>
        </>
      );
    if (quick?.retry)
      return (
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={() => void answer(item, 'continueWorkflow', { instance: quick.instance })}
        >
          Retry
        </button>
      );
    if (quick?.instance)
      return (
        <>
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => void answer(item, 'approveGate', { instance: quick.instance })}
          >
            Approve
          </button>
          <button type="button" className="secondary" onClick={() => open(item.target)}>
            Request changes
          </button>
        </>
      );
    return (
      <button type="button" className="secondary inbox-action" onClick={() => open(item.target)}>
        {inboxAction(item.category, item.status)}
      </button>
    );
  }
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
              <button type="button" className="inbox-open" onClick={() => openItem(item)}>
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
              </button>
              <div className="inbox-actions">{actions(item)}</div>
              {errors[item.id] && (
                <p role="alert" className="inbox-error">
                  {errors[item.id]}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {filter === 'mention' && (
        <p className="inbox-note">
          A mention stays here until you open it or mark it done. Teammates see only their own.
        </p>
      )}
    </section>
  );
}
