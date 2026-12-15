import { useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Sailboat, Terminal, Workflow } from 'lucide-react';
import {
  command,
  useRuntime,
  type RuntimeAction,
  type RuntimeState,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { nameInitials } from '../../shared/lib/initials';
import { formatAgo, formatDateTime } from '../../shared/lib/time';
import { contentBefore } from '../../shared/lib/proposed-change';
import { toolName } from '../../shared/lib/tool-names';
import { ProposedChange } from '../../shared/ui/ProposedChange';
import { lastMessage, recentSteps } from './inbox-context';
import { attentionItems, type AttentionItem, type AttentionTarget } from './attention';
import {
  inboxAction,
  inboxCategory,
  inboxDetail,
  inboxFilters,
  inboxLine,
  type InboxCategory,
} from './inbox';
import './inbox.css';

/** Attention items for the Inbox and its sidebar count; pages without attention data load it separately. */
export function useInbox(state: RuntimeState | null, failed: boolean, loadGlobal: boolean) {
  const global = useRuntime(undefined, 'attention', loadGlobal);
  const current = loadGlobal ? global.state : state;
  return {
    state: current,
    items: current ? attentionItems(current) : [],
    loading: !current,
    disconnected: loadGlobal ? !!global.error : failed,
  };
}

type Row = AttentionItem & { category: InboxCategory };

/** The run behind a row, loaded only for the row that is open. */
function useRun(item: AttentionItem | undefined) {
  const id = item?.id.startsWith('session:') ? item.id.slice('session:'.length) : '';
  const { state } = useRuntime(id || undefined, false, !!id);
  return id ? state?.sessions.find((session) => session.id === id) : undefined;
}

/** Who is asking, as on a board card: the agent's ship, a person's initials, or a workflow. */
function From({ from }: { from: AttentionItem['from'] }) {
  return (
    <span className={`inbox-from is-${from.kind}`} title={from.name} aria-hidden="true">
      {from.kind === 'agent' ? (
        <Sailboat size={14} />
      ) : from.kind === 'workflow' ? (
        <Workflow size={13} />
      ) : (
        nameInitials(from.name)
      )}
    </span>
  );
}

/** The ticket key, or the pull request number, that leads a row's second line. */
function itemKey(item: AttentionItem) {
  if (item.ticketId) return `CVY-${item.ticketId}`;
  if (item.target.kind === 'review' && item.target.id.startsWith('pull-'))
    return item.reason?.match(/#\d+/)?.[0];
  return undefined;
}

/** What opening the row's own page is called in the preview's header. */
function openLabel(target: AttentionTarget) {
  if (target.kind === 'conversation') return 'Open chat';
  if (target.kind === 'review') return 'Open review';
  if (target.kind === 'workflow') return 'Open run';
  return 'Open ticket';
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
  const [selectedId, setSelectedId] = useState('');
  const [reply, setReply] = useState('');
  // On a phone the list and the preview take turns; this says the preview is showing.
  const [reading, setReading] = useState(false);
  // Mentions marked done leave at once, before the next snapshot confirms it.
  const [done, setDone] = useState<string[]>([]);
  const items: Row[] = inbox.items
    .filter((item) => !item.mentionId || !done.includes(item.mentionId))
    .map((item) => ({ ...item, category: inboxCategory(item.status) }))
    // Newest first; rows that don't say when sort last.
    .sort((a, b) => (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0));
  const shown = items.filter((item) => filter === 'all' || item.category === filter);
  // The first row is open until you pick another, and the next one opens when it leaves.
  const selected = shown.find((item) => item.id === selectedId) ?? shown[0];
  const run = useRun(selected);

  /** Answer in place: take control of the run, then allow, deny or approve. */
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
  /** Leaving for a mention's ticket reads it, so it leaves the Inbox too. */
  function go(item: AttentionItem, target: AttentionTarget) {
    if (item.mentionId) void dismiss(item);
    open(target);
  }
  function pick(item: Row) {
    if (item.id !== selected?.id) setReply('');
    setSelectedId(item.id);
    setReading(true);
  }
  /** Up and down move through the list, as in a mail inbox. */
  function step(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const at = shown.findIndex((item) => item.id === selected?.id);
    const next =
      shown[Math.max(0, Math.min(shown.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    setReply('');
    setSelectedId(next.id);
    event.currentTarget
      .querySelector<HTMLButtonElement>(`[data-item="${CSS.escape(next.id)}"]`)
      ?.focus();
  }
  function actions(item: Row) {
    if (item.mentionId)
      return (
        <>
          <button type="button" className="primary" onClick={() => go(item, item.target)}>
            Reply on ticket
          </button>
          <button type="button" className="secondary" onClick={() => void dismiss(item)}>
            Done
          </button>
        </>
      );
    const quick = item.answer;
    const disabled = busy === item.id;
    const question = run?.pendingQuestion;
    if (run && question?.id)
      return (
        <>
          <button
            type="button"
            className="primary"
            disabled={disabled || !reply.trim()}
            onClick={() =>
              void answer({ ...item, answer: { sessionId: run.id } }, 'answerQuestion', {
                questionId: question.id,
                values: { answer: reply },
              }).then(() => setReply(''))
            }
          >
            Send answer
          </button>
        </>
      );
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
          className="primary"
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
      <button type="button" className="primary" onClick={() => open(item.target)}>
        {inboxAction(item) === 'Open' ? openLabel(item.target) : inboxAction(item)}
      </button>
    );
  }
  function preview(item: Row) {
    const key = itemKey(item);
    // When the row can't be answered here, its one action already opens its page.
    const answerable = !!item.mentionId || !!item.answer || !!run?.pendingQuestion?.id;
    const said = run && lastMessage(run.events);
    const pending = run?.pending;
    const steps = run ? recentSteps(run.events) : [];
    return (
      <article className="inbox-preview" aria-label={item.title}>
        <header>
          <button
            type="button"
            className="inbox-back secondary"
            aria-label="Back to the Inbox"
            onClick={() => setReading(false)}
          >
            <ArrowLeft size={15} aria-hidden="true" />
          </button>
          {key && <span className="inbox-key">{key}</span>}
          <span className="inbox-spacer" />
          {answerable && item.target.kind !== 'ticket' && (
            <button type="button" className="secondary" onClick={() => go(item, item.target)}>
              {openLabel(item.target)}
            </button>
          )}
          {item.ticketId && (
            <button
              type="button"
              className="secondary"
              onClick={() => go(item, { kind: 'ticket', id: item.ticketId! })}
            >
              Open ticket
            </button>
          )}
        </header>
        <div className="inbox-preview-body">
          <h2>{item.title}</h2>
          <p className="inbox-meta">
            {item.category === 'mention' ? 'Mentioned you' : item.status}
            {item.from.name !== item.title && ` · ${item.from.name}`}
            {item.at && (
              <>
                {' · '}
                <time dateTime={item.at}>{formatDateTime(item.at)}</time>
              </>
            )}
          </p>
          {said && (
            <div className="inbox-said">
              <From from={item.from} />
              <div>
                <strong>{item.from.name}</strong>
                <p>{said}</p>
              </div>
            </div>
          )}
          <div className="inbox-ask">
            <p className={item.category === 'mention' ? 'inbox-quote' : undefined}>
              {pending && <Terminal size={14} aria-hidden="true" />}
              {item.category === 'mention'
                ? item.reason
                : pending
                  ? toolName(pending.tool)
                  : inboxDetail(item.status, item.reason)}
            </p>
            {pending?.args != null && (
              <div className="inbox-change">
                <ProposedChange
                  tool={pending.tool}
                  args={pending.args as Record<string, unknown>}
                  before={contentBefore(run!.events, pending.id)}
                />
              </div>
            )}
            {run?.pendingQuestion?.id && (
              <textarea
                className="inbox-reply"
                aria-label="Your answer"
                placeholder="Your answer"
                value={reply}
                onChange={(event) => setReply(event.target.value)}
              />
            )}
            <div className="inbox-actions">{actions(item)}</div>
          </div>
          {steps.length > 0 && (
            <section className="inbox-steps" aria-label="Earlier in this run">
              <h3>Earlier in this run</h3>
              <ul>
                {steps.map((step, index) => (
                  <li key={index} className={step.ok ? undefined : 'is-failed'}>
                    {step.name}
                    {step.detail && <code>{step.detail}</code>}
                    {!step.ok && <span>failed</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {errors[item.id] && (
            <p role="alert" className="inbox-error">
              {errors[item.id]}
            </p>
          )}
        </div>
      </article>
    );
  }
  return (
    <section className={`inbox-page${reading ? ' is-reading' : ''}`} aria-label="Inbox">
      <div className="inbox-list">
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
          <ul onKeyDown={step}>
            {shown.map((item) => {
              const key = itemKey(item);
              return (
                <li key={item.id} className={`inbox-${item.category}`}>
                  <button
                    type="button"
                    className="inbox-row"
                    data-item={item.id}
                    aria-current={item.id === selected?.id ? 'true' : undefined}
                    onClick={() => pick(item)}
                  >
                    <From from={item.from} />
                    <strong>{item.title}</strong>
                    {item.at && (
                      <time dateTime={item.at} title={formatDateTime(item.at)}>
                        {formatAgo(item.at)}
                      </time>
                    )}
                    <small>
                      {key && <span className="inbox-key">{key}</span>}
                      {inboxLine(item)}
                    </small>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {filter === 'mention' && (
          <p className="inbox-note">
            A mention stays here until you open its ticket or mark it done. Teammates see only their
            own.
          </p>
        )}
      </div>
      {selected ? preview(selected) : <div className="inbox-preview is-empty" />}
    </section>
  );
}
