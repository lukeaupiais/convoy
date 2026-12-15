import { useEffect, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArchiveRestore,
  Link2,
  MessageCircleQuestion,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  Settings,
  Trash2,
} from 'lucide-react';
import { Select } from '../../shared/ui/Select';
import { Menu } from '../../shared/ui/Menu';
import { formatDateTime } from '../../shared/lib/time';
import { command, type Conversation, type RuntimeState } from '../../shared/api/runtime';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { errorMessage } from '../../shared/lib/error';
import { SessionChat } from './SessionChat';
import { LinkTicketDialog } from './LinkTicketDialog';
import { ScheduledTaskList, ScheduledTaskView } from './ScheduledTasks';
import { ScheduledTaskDialog } from './ScheduledTaskDialog';
import { inProject, runSessionIds } from './recent-chats';
import { SideQuestion } from './SideQuestion';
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
  projectId,
}: {
  state: RuntimeState;
  /** The project a new scheduled task goes in. */
  projectId?: string;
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
  const [renaming, setRenaming] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [chatError, setChatError] = useState('');
  const [aside, setAside] = useState(false);
  const all = state.conversations ?? [];
  // Agent runs (workflow runs and ticket runs) have their own chats. Chat lists your own
  // conversations and keeps the runs one tab away.
  const runSessions = runSessionIds(state);
  const isRun = (c: Conversation) => runSessions.has(c.sessionId);
  const selected = all.find((c) => c.id === selectedId);
  const selectedRun = !!selected && isRun(selected);
  // A scheduled task's chats are listed under the task, not with your own chats.
  const selectedTaskId = selected?.scheduledTaskId;
  const [list, setList] = useState<'chats' | 'runs' | 'scheduled'>(
    selectedTaskId ? 'scheduled' : selectedRun ? 'runs' : 'chats',
  );
  const runsShown = list === 'runs';
  const [taskId, setTaskId] = useState(selectedTaskId ?? '');
  const [editing, setEditing] = useState<'new' | string | null>(null);
  // Opening a run from its ticket or task shows the list it belongs to.
  useEffect(() => {
    if (selectedTaskId) {
      setList('scheduled');
      setTaskId(selectedTaskId);
    } else if (selectedRun) setList('runs');
  }, [selectedId, selectedRun, selectedTaskId]);
  const tasks = (state.scheduledTasks ?? []).filter(
    (t) => !projectId || t.projectId === projectId || t.id === selectedTaskId,
  );
  const task = tasks.find((t) => t.id === taskId) ?? tasks[0];
  const showTask = list === 'scheduled' && !selectedTaskId;
  const showList = (next: typeof list) => {
    setList(next);
    if (selectedTaskId) select('');
  };
  // Helper agents open from their chat's background tasks, not from the list. Chats lists the
  // project's own chats, as a project does in ChatGPT and Claude.
  const own = all.filter((c) => !c.helperOf && (inProject(c, projectId) || c.id === selectedId));
  const runCount = own.filter(isRun).length;
  const listed = own.filter((c) => !c.scheduledTaskId && isRun(c) === runsShown);
  const archivedCount = listed.filter((c) => c.archived).length;
  // Archived chats stay out of the list until shown; the open one stays visible.
  const conversations = listed.filter((c) => !c.archived || showArchived || c.id === selectedId);
  // Pinned chats come first, then chats that need you, then the most recent; with none
  // chosen, the top one opens.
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
      Number(!!a.archived) - Number(!!b.archived) ||
      Number(!!b.pinned) - Number(!!a.pinned) ||
      attention(a.sessionId) - attention(b.sessionId) ||
      (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
    );
  });
  // An open chat gets the whole width, like Claude and ChatGPT; with none open, this is All chats.
  const current = selected;
  // A side question belongs to the chat it was asked in.
  useEffect(() => setAside(false), [current?.id]);
  // Cmd/Ctrl+; opens a side question, as in Claude Code's desktop app.
  useEffect(() => {
    const open = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ';') {
        e.preventDefault();
        setAside(true);
      }
    };
    window.addEventListener('keydown', open);
    return () => window.removeEventListener('keydown', open);
  }, []);
  async function updateChat(
    chat: Conversation,
    patch: { title?: string; pinned?: boolean; archived?: boolean },
  ) {
    setChatError('');
    try {
      await command('updateChat', { conversationId: chat.id, ...patch });
    } catch (caught) {
      setChatError(errorMessage(caught));
    }
  }
  async function deleteChat(chat: Conversation) {
    if (
      !(await confirmAction(`Delete “${chat.title}”? Its messages can’t be recovered.`, {
        confirmLabel: 'Delete',
      }))
    )
      return;
    setChatError('');
    try {
      await command('deleteChat', { conversationId: chat.id });
      select('');
    } catch (caught) {
      setChatError(errorMessage(caught));
    }
  }
  function rename(chat: Conversation, value: string) {
    setRenaming(false);
    const title = value.trim();
    if (title && title !== chat.title) void updateChat(chat, { title });
  }
  const tickets = state.tickets.filter((t) => current?.linkedTicketIds.includes(t.id));
  // A run's chat leads back to the ticket it works on.
  const runTicket =
    current && selectedRun
      ? state.tickets.find((t) => t.executionSessionId === current.sessionId)
      : undefined;
  const helperParent = current?.helperOf
    ? all.find((c) => c.sessionId === current.helperOf)
    : undefined;
  return (
    <section className={`chat-workspace${current ? ' has-chat' : ''}`} aria-label="Chat">
      <div className="conversation-list">
        <div className="conversation-heading" role="tablist" aria-label="Chat lists">
          <button
            type="button"
            role="tab"
            aria-selected={list === 'chats'}
            onClick={() => showList('chats')}
          >
            Chats
          </button>
          {runCount > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={runsShown}
              onClick={() => showList('runs')}
            >
              Agent runs <span>{runCount}</span>
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={list === 'scheduled'}
            onClick={() => setList('scheduled')}
          >
            Scheduled {tasks.length > 0 && <span>{tasks.length}</span>}
          </button>
        </div>
        {list === 'scheduled' && (
          <ScheduledTaskList
            tasks={tasks}
            selectedId={task?.id}
            open={(id) => {
              setTaskId(id);
              if (selectedTaskId) select('');
            }}
            create={projectId ? () => setEditing('new') : undefined}
          />
        )}
        <div className="conversation-search" hidden={list === 'scheduled'}>
          <Search size={14} />
          <input
            aria-label="Search chats"
            placeholder="Search chats…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="conversation-items" hidden={list === 'scheduled'}>
          {ordered
            .filter((c) => c.title.toLowerCase().includes(query.toLowerCase()))
            .map((c) => (
              <button
                key={c.id}
                className={`${c.id === current?.id ? 'selected' : ''}${c.archived ? ' is-archived' : ''}`}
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
                <strong>
                  {c.pinned && <Pin size={11} aria-label="Pinned" className="conversation-pin" />}
                  {c.title}
                </strong>
                <small>
                  {(() => {
                    const conversationSession = state.sessions.find(
                      (session) => session.id === c.sessionId,
                    );
                    // A run's state in the word every screen uses; a quiet chat says when it
                    // last moved. The list is already the project's, so it doesn't name it.
                    const word = conversationSession && sessionRunWord(conversationSession);
                    if (word && !['Done', 'Paused', 'Cancelled'].includes(word)) return word;
                    return c.updatedAt ? formatDateTime(c.updatedAt) : '';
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
          {archivedCount > 0 && (
            <button
              type="button"
              className="conversation-archived-toggle"
              aria-expanded={showArchived}
              onClick={() => setShowArchived((shown) => !shown)}
            >
              {showArchived ? 'Hide archived' : `Archived (${archivedCount})`}
            </button>
          )}
        </div>
      </div>
      <div className="conversation-main">
        {showTask ? (
          task ? (
            <ScheduledTaskView
              state={state}
              task={task}
              edit={() => setEditing(task.id)}
              openChat={select}
              removed={() => setTaskId('')}
            />
          ) : (
            <div className="chat-empty">
              <h1>Nothing scheduled yet</h1>
              {projectId && (
                <button className="secondary" onClick={() => setEditing('new')}>
                  New scheduled task
                </button>
              )}
            </div>
          )
        ) : !current ? (
          <div className="chat-empty">
            <h1>{selectedId ? 'Opening chat…' : 'Pick a chat, or start a new one'}</h1>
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
                {helperParent && (
                  <button
                    type="button"
                    className="helper-parent"
                    title={`Back to ${helperParent.title}`}
                    onClick={() => select(helperParent.id)}
                  >
                    <ArrowLeft size={14} aria-hidden="true" />
                    {helperParent.title}
                  </button>
                )}
                {runTicket && (
                  <button
                    type="button"
                    className="helper-parent"
                    title={`Back to CVY-${runTicket.id} · ${runTicket.title}`}
                    onClick={() => openTicket(runTicket.id)}
                  >
                    <ArrowLeft size={14} aria-hidden="true" />
                    CVY-{runTicket.id} · {runTicket.title}
                  </button>
                )}
                {renaming ? (
                  <input
                    aria-label="Chat name"
                    defaultValue={current.title}
                    maxLength={200}
                    autoFocus
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={(e) => rename(current, e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') setRenaming(false);
                    }}
                  />
                ) : (
                  <h1 title={current.title} onDoubleClick={() => setRenaming(true)}>
                    {current.title}
                  </h1>
                )}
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
                <button type="button" role="menuitem" onClick={() => setAside(true)}>
                  <MessageCircleQuestion size={15} aria-hidden="true" /> Side question
                </button>
                <button type="button" role="menuitem" onClick={() => setRenaming(true)}>
                  <Pencil size={15} aria-hidden="true" /> Rename
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void updateChat(current, { pinned: !current.pinned })}
                >
                  {current.pinned ? (
                    <PinOff size={15} aria-hidden="true" />
                  ) : (
                    <Pin size={15} aria-hidden="true" />
                  )}{' '}
                  {current.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void updateChat(current, { archived: !current.archived })}
                >
                  {current.archived ? (
                    <ArchiveRestore size={15} aria-hidden="true" />
                  ) : (
                    <Archive size={15} aria-hidden="true" />
                  )}{' '}
                  {current.archived ? 'Unarchive' : 'Archive'}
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
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  onClick={() => void deleteChat(current)}
                >
                  <Trash2 size={15} aria-hidden="true" /> Delete
                </button>
              </Menu>
            </header>
            {chatError && (
              <p className="conversation-error" role="alert">
                {chatError}
              </p>
            )}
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
            {aside && <SideQuestion sessionId={current.sessionId} close={() => setAside(false)} />}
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
      {editing && projectId && (
        <ScheduledTaskDialog
          state={state}
          projectId={projectId}
          task={editing === 'new' ? undefined : tasks.find((t) => t.id === editing)}
          close={(saved) => {
            setEditing(null);
            if (saved) setTaskId(saved.id);
          }}
        />
      )}
    </section>
  );
}
