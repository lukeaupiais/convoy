import { useEffect, useRef, useState } from 'react';
import {
  command,
  type RuntimeState,
  type Ticket,
  type TicketActivityEntry,
} from '../../shared/api/runtime';
import { newId } from '../../shared/lib/browser';
import { WorkflowArtifactContent as MarkdownDocument } from '../workflows';
import {
  activityActorName,
  activitySentence,
  relativeTime,
  shownInTimeline,
} from './ticket-activity';
import { errorMessage } from '../../shared/lib/error';
import { formatDateTime } from '../../shared/lib/time';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { MentionTextarea } from './MentionTextarea';
import { editableComment, mentionCandidates, storedComment, type Mentioned } from './mentions';

type ActivityFilter = 'all' | 'comments' | 'history';
const activityFilters: [ActivityFilter, string][] = [
  ['all', 'All'],
  ['comments', 'Comments'],
  ['history', 'History'],
];

/** A person's initials for their avatar: "Maya Kerr" is MK. */
export const nameInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** The people a comment on this ticket can mention, best matches first. */
function commentCandidates(state: RuntimeState, ticket: Ticket) {
  return (query: string) =>
    mentionCandidates(
      (state.projectMembers ?? []).filter((member) => member.projectId === ticket.projectId),
      {
        assigneeId: ticket.assignee?.kind === 'user' ? ticket.assignee.id : undefined,
        reviewerId: ticket.reviewerId,
        currentUserId: state.currentUser?.id,
      },
      query,
    );
}

/** The ticket's activity, oldest first, like Jira's: All, Comments or History. */
export function TicketTimeline({
  state,
  ticket,
  runtimeAvailable,
  onError,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
  onError: (message: string) => void;
}) {
  const [filter, setFilter] = useState<ActivityFilter>('comments');
  const [editing, setEditing] = useState<{
    id: string;
    body: string;
    picked: Mentioned[];
  } | null>(null);
  // Which action is running, so its button can say so.
  const [pending, setPending] = useState<'' | 'save' | 'other'>('');
  const busy = pending !== '';
  const [older, setOlder] = useState<TicketActivityEntry[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const timeline = useRef<HTMLElement>(null);
  const editedId = useRef<string | null>(null);
  // When an edit ends, focus goes back to that comment's Edit button.
  useEffect(() => {
    if (editing || !editedId.current) return;
    timeline.current
      ?.querySelector<HTMLButtonElement>(`[data-edit-comment="${editedId.current}"]`)
      ?.focus();
    editedId.current = null;
  }, [editing]);
  const latest = (state.ticketActivity ?? []).filter((entry) => entry.ticketId === ticket.id);
  // Older pages are loaded on request; the snapshot's copy of an entry always wins.
  const entries = [
    ...older.filter((entry) => !latest.some((value) => value.id === entry.id)),
    ...latest,
  ];
  const firstSequence = entries[0]?.sequence ?? 1;
  const names = {
    currentUserId: state.currentUser?.id,
    userName: (id: string) =>
      state.projectMembers?.find((member) => member.userId === id)?.displayName ??
      (id === state.currentUser?.id ? state.currentUser.displayName : undefined),
  };
  const now = Date.now();
  const candidates = commentCandidates(state, ticket);
  async function run(action: () => Promise<unknown>, kind: 'save' | 'other' = 'other') {
    setPending(kind);
    try {
      await action();
      return true;
    } catch (reason) {
      onError(errorMessage(reason));
      return false;
    } finally {
      setPending('');
    }
  }
  async function saveEdit() {
    if (!editing?.body.trim()) return;
    const saved = await run(
      () =>
        command('editTicketComment', {
          entryId: editing.id,
          body: storedComment(editing.body, editing.picked),
        }),
      'save',
    );
    if (saved) setEditing(null);
  }
  const shown = entries
    .filter(shownInTimeline)
    .filter((entry) =>
      filter === 'all' ? true : (entry.kind === 'comment') === (filter === 'comments'),
    );
  const mine = (entry: TicketActivityEntry) =>
    entry.actor.kind === 'user' && entry.actor.id === state.currentUser?.id;
  return (
    <section ref={timeline} className="ticket-timeline" aria-label="Activity">
      <header className="ticket-timeline-heading">
        <h2>Activity</h2>
        <div className="ticket-timeline-filter" role="group" aria-label="Show">
          {activityFilters.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      {firstSequence > 1 && (
        <button
          type="button"
          className="ticket-text-action"
          disabled={busy || !runtimeAvailable}
          onClick={() => {
            setLoadingOlder(true);
            void run(async () => {
              const page = await command('readTicketActivity', {
                ticketId: ticket.id,
                beforeSequence: firstSequence,
              });
              setOlder((current) => [...page.result.entries, ...current]);
            }).finally(() => setLoadingOlder(false));
          }}
        >
          {loadingOlder ? 'Loading older activity…' : 'Show older activity'}
        </button>
      )}
      {!shown.length && (
        <p className="ticket-empty">
          {filter === 'comments' ? 'No comments yet.' : 'Nothing has happened yet.'}
        </p>
      )}
      <ol>
        {shown.map((entry) =>
          entry.kind === 'comment' ? (
            <li key={entry.id} className="ticket-timeline-comment">
              <span className="ticket-avatar" aria-hidden="true">
                {nameInitials(
                  mine(entry)
                    ? (state.currentUser?.displayName ?? 'You')
                    : activityActorName(entry.actor, names),
                )}
              </span>
              <header>
                <strong>{activityActorName(entry.actor, names)}</strong>
                <time dateTime={entry.at} title={formatDateTime(entry.at)}>
                  {relativeTime(entry.at, now)}
                </time>
                {'editedAt' in entry.data && <span>edited</span>}
                {mine(entry) && !('deleted' in entry.data) && editing?.id !== entry.id && (
                  <span className="ticket-timeline-actions">
                    <button
                      type="button"
                      data-edit-comment={entry.id}
                      disabled={busy || !runtimeAvailable}
                      onClick={() => {
                        if (!('body' in entry.data)) return;
                        editedId.current = entry.id;
                        const { text, picked } = editableComment(entry.data.body);
                        setEditing({ id: entry.id, body: text, picked });
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy || !runtimeAvailable}
                      onClick={async () => {
                        if (
                          !(await confirmAction('Delete this comment?', { confirmLabel: 'Delete' }))
                        )
                          return;
                        void run(() => command('deleteTicketComment', { entryId: entry.id }));
                      }}
                    >
                      Delete
                    </button>
                  </span>
                )}
              </header>
              {'deleted' in entry.data ? (
                <p className="ticket-timeline-deleted">Comment deleted.</p>
              ) : editing?.id === entry.id ? (
                <div className="ticket-comment-box">
                  <MentionTextarea
                    aria-label="Edit comment"
                    autoFocus
                    value={editing.body}
                    candidates={candidates}
                    onChange={(body) => setEditing((current) => current && { ...current, body })}
                    onPick={(person) =>
                      setEditing(
                        (current) => current && { ...current, picked: [...current.picked, person] },
                      )
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        // Escape cancels the edit instead of closing the whole ticket.
                        event.preventDefault();
                        event.stopPropagation();
                        setEditing(null);
                      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                        event.preventDefault();
                        void saveEdit();
                      }
                    }}
                  />
                  <div>
                    <button type="button" className="secondary" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || !editing.body.trim()}
                      onClick={() => void saveEdit()}
                    >
                      {pending === 'save' ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : (
                <MarkdownDocument text={entry.data.body} />
              )}
            </li>
          ) : (
            <li key={entry.id} className="ticket-timeline-event">
              <span>{activitySentence(entry, names)}</span>
              <time dateTime={entry.at} title={formatDateTime(entry.at)}>
                {relativeTime(entry.at, now)}
              </time>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}

/** The comment box, kept at the foot of the ticket like Jira's. */
export function TicketCommentBox({
  state,
  ticket,
  runtimeAvailable,
  onError,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable: boolean;
  onError: (message: string) => void;
}) {
  const [draft, setDraft] = useState('');
  // The people picked from the suggestions, so their `@Name` is stored as a mention.
  const [picked, setPicked] = useState<Mentioned[]>([]);
  const [requestId, setRequestId] = useState(newId);
  const [posting, setPosting] = useState(false);
  async function send() {
    if (!draft.trim() || posting) return;
    setPosting(true);
    try {
      await command('addTicketComment', {
        ticketId: ticket.id,
        body: storedComment(draft, picked),
        requestId,
      });
      setDraft('');
      setPicked([]);
      setRequestId(newId());
    } catch (reason) {
      onError(errorMessage(reason));
    } finally {
      setPosting(false);
    }
  }
  return (
    <div className="ticket-comment-box ticket-comment-dock">
      <span className="ticket-avatar" aria-hidden="true">
        {nameInitials(state.currentUser?.displayName ?? 'You')}
      </span>
      <MentionTextarea
        aria-label="Add a comment"
        placeholder="Add a comment… Type @ to mention someone."
        value={draft}
        disabled={!runtimeAvailable}
        candidates={commentCandidates(state, ticket)}
        onChange={setDraft}
        onPick={(person) => setPicked((current) => [...current, person])}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      {draft.trim() && (
        <div>
          <button
            type="button"
            className="primary"
            disabled={posting || !runtimeAvailable}
            onClick={() => void send()}
          >
            {posting ? 'Posting…' : 'Comment'}
          </button>
        </div>
      )}
    </div>
  );
}
