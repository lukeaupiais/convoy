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

/** The ticket's activity, oldest first, ending in a comment box. */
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
  const [draft, setDraft] = useState('');
  // The people picked from the suggestions, so their `@Name` is stored as a mention.
  const [picked, setPicked] = useState<Mentioned[]>([]);
  const [requestId, setRequestId] = useState(newId);
  const [editing, setEditing] = useState<{
    id: string;
    body: string;
    picked: Mentioned[];
  } | null>(null);
  // Which action is running, so its button can say so.
  const [pending, setPending] = useState<'' | 'post' | 'save' | 'other'>('');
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
  const candidates = (query: string) =>
    mentionCandidates(
      (state.projectMembers ?? []).filter((member) => member.projectId === ticket.projectId),
      {
        assigneeId: ticket.assignee?.kind === 'user' ? ticket.assignee.id : undefined,
        reviewerId: ticket.reviewerId,
        currentUserId: state.currentUser?.id,
      },
      query,
    );
  async function run(action: () => Promise<unknown>, kind: 'post' | 'save' | 'other' = 'other') {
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
  async function send() {
    if (!draft.trim()) return;
    const sent = await run(
      () =>
        command('addTicketComment', {
          ticketId: ticket.id,
          body: storedComment(draft, picked),
          requestId,
        }),
      'post',
    );
    if (sent) {
      setDraft('');
      setPicked([]);
      setRequestId(newId());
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
  const mine = (entry: TicketActivityEntry) =>
    entry.actor.kind === 'user' && entry.actor.id === state.currentUser?.id;
  return (
    <section ref={timeline} className="ticket-timeline" aria-label="Activity">
      <h2 className="sr-only">Activity</h2>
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
      <ol>
        {entries.filter(shownInTimeline).map((entry) =>
          entry.kind === 'comment' ? (
            <li key={entry.id} className="ticket-timeline-comment">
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
      <div className="ticket-comment-box">
        <MentionTextarea
          aria-label="Leave a comment"
          placeholder="Leave a comment… Type @ to mention someone."
          value={draft}
          disabled={!runtimeAvailable}
          candidates={candidates}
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
              disabled={busy || !runtimeAvailable}
              onClick={() => void send()}
            >
              {pending === 'post' ? 'Posting…' : 'Comment'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
