import { useState } from 'react';
import { Search, Link2, MoreHorizontal, Settings } from 'lucide-react';
import { Select } from '../../shared/ui/Select';
import { Menu } from '../../shared/ui/Menu';
import { formatDateTime } from '../../shared/lib/time';
import type { Conversation, RuntimeState } from '../../shared/api/runtime';
import { SessionChat } from './SessionChat';
import './chat-experience.css';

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
  const [settingsRequest, setSettingsRequest] = useState({ sessionId: '', sequence: 0 });
  const conversations = state.conversations ?? [];
  const current =
    conversations.find((c) => c.id === selectedId) ?? (!selectedId ? conversations[0] : undefined);
  const tickets = state.tickets.filter((t) => current?.linkedTicketIds.includes(t.id));
  return (
    <section className="chat-workspace" aria-label="Chat">
      <div className="conversation-list">
        <div className="conversation-heading">Chats</div>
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
          {[...conversations]
            .sort((a, b) => {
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
            })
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
                  const live = ['running', 'queued'].includes(conversationSession?.status ?? '');
                  const attention = ['waiting_approval', 'waiting_question'].includes(
                    conversationSession?.status ?? '',
                  );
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
                    if (conversationSession?.status === 'waiting_approval')
                      return 'Approval needed';
                    if (conversationSession?.status === 'waiting_question')
                      return 'Question waiting';
                    if (['running', 'queued'].includes(conversationSession?.status ?? ''))
                      return 'Working';
                    const place =
                      state.projects.find((p) => p.id === c.projectId)?.name ?? 'Personal chat';
                    return c.updatedAt ? `${place} · ${formatDateTime(c.updatedAt)}` : place;
                  })()}
                </small>
              </button>
            ))}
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
            <SessionChat
              key={current.sessionId}
              sessionId={current.sessionId}
              headerTarget={headerTarget}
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
          </>
        )}
      </div>
    </section>
  );
}
