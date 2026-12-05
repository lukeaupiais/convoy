import { useEffect, useState } from 'react';
import { Search, Link2, MoreHorizontal, Settings } from 'lucide-react';
import { Select } from '../../shared/ui/Select';
import { Menu } from '../../shared/ui/Menu';
import { formatDateTime } from '../../shared/lib/time';
import type { Conversation, RuntimeState } from '../../shared/api/runtime';
import { SessionChat } from './SessionChat';
import { LinkTicketDialog } from './LinkTicketDialog';
import './chat-experience.css';
import { sessionRunWord } from '../../shared/lib/run-state';

export function ChatWorkspace({
  state,
  selectedId,
  select,
  create,
  openTicket,
  openWorkflowRun,
  openReview,
  openProviders,
  openAgents,
  createTicket,
}: {
  state: RuntimeState;
  selectedId: string;
  select: (id: string) => void;
  create: () => void;
  openTicket: (id: number) => void;
  openWorkflowRun?: (runId: string) => void;
  openReview: (sessionId: string) => void;
  openProviders: () => void;
  openAgents?: () => void;
  /** New ticket from a message in this chat; the ticket is linked back to the chat. */
  createTicket?: (conversation: Conversation, text: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null);
  const [paneTarget, setPaneTarget] = useState<HTMLDivElement | null>(null);
  const [settingsRequest, setSettingsRequest] = useState({ sessionId: '', sequence: 0 });
  const [linking, setLinking] = useState(false);
  const all = state.conversations ?? [];
  // A ticket's agent run has its own chat. Those live with the ticket, so Chat lists your own
  // conversations and keeps the runs one tab away.
  const runSessions = new Set(state.tickets.map((t) => t.executionSessionId).filter(Boolean));
  const isRun = (c: Conversation) => runSessions.has(c.sessionId);
  const selected = all.find((c) => c.id === selectedId);
  const selectedRun = !!selected && isRun(selected);
  const [runsShown, setShowRuns] = useState(selectedRun);
  // Opening a run from its ticket shows the list it belongs to.
  useEffect(() => {
    if (selectedRun) setShowRuns(true);
  }, [selectedId, selectedRun]);
  const runCount = all.filter(isRun).length;
  const conversations = all.filter((c) => isRun(c) === runsShown);
  // Chats that need you come first, then the most recent; with none chosen, the top one opens.
  const ordered = [...conversations].sort((a, b) => {
    const attention = (id: string) => {
      const status = state.sessions.find((session) => session.id === id)?.status;
      return ['waiting_approval', 'waiting_question'].includes(status ?? '')
        ? 0
        : ['running', 'queued'].includes(status ?? '')
          ? 1
          : 2;
    };
    return (
      attention(a.sessionId) - attention(b.sessionId) ||
      (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
    );
  });
  const current = selected ?? (!selectedId ? ordered[0] : undefined);
  const tickets = state.tickets.filter((t) => current?.linkedTicketIds.includes(t.id));
  return (
    <section className="chat-workspace" aria-label="Chat">
      <div className="conversation-list">
        <div className="conversation-heading" role="tablist" aria-label="Chat lists">
          <button
            type="button"
            role="tab"
            aria-selected={!runsShown}
            onClick={() => setShowRuns(false)}
          >
            Chats
          </button>
          {runCount > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={runsShown}
              onClick={() => setShowRuns(true)}
            >
              Agent runs <span>{runCount}</span>
            </button>
          )}
        </div>
        <div className="conversation-search">
          <Search size={14} />
          <input
            aria-label="Search chats"
            placeholder="Search chats…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="conversation-items">
          {ordered
            .filter((c) => c.title.toLowerCase().includes(query.toLowerCase()))
            .map((c) => (
              <button
                key={c.id}
                className={c.id === current?.id ? 'selected' : ''}
                aria-pressed={c.id === current?.id}
                onClick={() => select(c.id)}
              >
                {(() => {
                  const conversationSession = state.sessions.find(
                    (session) => session.id === c.sessionId,
                  );
                  const word = conversationSession && sessionRunWord(conversationSession);
                  const live = word === 'Working' || word === 'Queued';
                  const attention = word === 'Needs you' || word === 'Failed';
                  return (
                    <span
                      className={`conversation-state${live ? ' is-live' : ''}${attention ? ' needs-attention' : ''}`}
                      aria-hidden="true"
                    />
                  );
                })()}
                <strong>{c.title}</strong>
                <small>
                  {(() => {
                    const conversationSession = state.sessions.find(
                      (session) => session.id === c.sessionId,
                    );
                    // A run's state in the word every screen uses; a quiet chat says where it is.
                    const word = conversationSession && sessionRunWord(conversationSession);
                    if (word && !['Done', 'Paused', 'Cancelled'].includes(word)) return word;
                    const place =
                      state.projects.find((p) => p.id === c.projectId)?.name ?? 'Personal chat';
                    return c.updatedAt ? `${place} · ${formatDateTime(c.updatedAt)}` : place;
                  })()}
                </small>
              </button>
            ))}
          {!query && !conversations.length && (
            <p className="conversation-no-results">
              {runsShown ? 'No agent runs yet.' : 'No chats yet.'}
            </p>
          )}
          {query &&
            !conversations.some((c) => c.title.toLowerCase().includes(query.toLowerCase())) && (
              <p className="conversation-no-results">No chats found.</p>
            )}
        </div>
      </div>
      <div className="conversation-main">
        {!current ? (
          <div className="chat-empty">
            <h1>{selectedId ? 'Opening chat…' : 'What shall we work on?'}</h1>
            {!selectedId && (
              <>
                <button className="secondary" onClick={create}>
                  New chat
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            <header className="conversation-header">
              <div className="conversation-title">
                <h1 title={current.title}>{current.title}</h1>
              </div>
              <div className="mobile-conversation-select">
                <Select
                  aria-label="Select chat"
                  value={current.id}
                  onChange={(e) => select(e.target.value)}
                >
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="conversation-run-controls" ref={setHeaderTarget} />
              <Menu
                key={current.id}
                label="Chat menu"
                className="conversation-menu"
                trigger={<MoreHorizontal size={18} aria-hidden="true" />}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    setSettingsRequest((previous) => ({
                      sessionId: current.sessionId,
                      sequence: previous.sequence + 1,
                    }))
                  }
                >
                  <Settings size={15} aria-hidden="true" /> Settings
                </button>
                {current.projectId && (
                  <button type="button" role="menuitem" onClick={() => setLinking(true)}>
                    <Link2 size={15} aria-hidden="true" /> Link a ticket…
                  </button>
                )}
                {tickets.length > 0 && (
                  <div role="group" aria-label="Related tickets">
                    <span className="ui-menu-heading">
                      <Link2 size={15} aria-hidden="true" /> Related tickets
                    </span>
                    {tickets.map((ticket) => (
                      <button
                        type="button"
                        role="menuitem"
                        key={ticket.id}
                        title={`CVY-${ticket.id} · ${ticket.title}`}
                        onClick={() => openTicket(ticket.id)}
                      >
                        CVY-{ticket.id} · {ticket.title}
                      </button>
                    ))}
                  </div>
                )}
              </Menu>
            </header>
            <div className="conversation-body">
              <SessionChat
                key={current.sessionId}
                sessionId={current.sessionId}
                headerTarget={headerTarget}
                paneTarget={paneTarget}
                settingsRequest={
                  settingsRequest.sessionId === current.sessionId ? settingsRequest.sequence : 0
                }
                openTicket={openTicket}
                openConversation={select}
                openWorkflowRun={openWorkflowRun}
                openReview={openReview}
                openProviders={openProviders}
                openAgents={openAgents}
                createTicket={createTicket && ((text) => createTicket(current, text))}
              />
              <div className="browser-pane-slot" ref={setPaneTarget} />
            </div>
            {linking && (
              <LinkTicketDialog
                state={state}
                conversation={current}
                close={() => setLinking(false)}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
