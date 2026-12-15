import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp,
  Check,
  Copy,
  ShieldCheck,
  X,
  SlidersHorizontal,
  ChartNoAxesColumn,
  TicketPlus,
  Pencil,
  RotateCcw,
  Undo2,
  ListChecks,
  Square,
  Terminal,
  Ticket,
  FileText,
  FileDiff,
} from 'lucide-react';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';
import { Select } from '../../shared/ui/Select';
import { MessageText } from './MessageText';
import {
  command,
  owns,
  useRuntime,
  type ChatMention,
  type ContextFile,
  type PluginWidget as PluginWidgetPage,
  type RuntimeAction,
  type Session,
} from '../../shared/api/runtime';
import { AttachmentComposer, AttachmentList } from './ChatAttachments';
import { SessionControls } from '../sessions';
import './chat.css';
import { copyText, newId } from '../../shared/lib/browser';
import { AgentMark } from '../../shared/ui/AgentMark';
import { useSessionStream } from '../../shared/api/useSessionStream';
import { buildTimeline } from './activity';
import { ToolGroup, InlineQuestion } from './ToolActivity';
import { AgentRunBar } from './AgentRunBar';
import { ApprovalDock } from './ApprovalDock';
import { agentName } from './agent-name';
import { formatDateTime } from '../../shared/lib/time';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { useTransient } from '../../shared/ui/useTransient';
import { countLabel } from '../../shared/lib/number';
import { sessionRunWord } from '../../shared/lib/run-state';
import { defaultModel, modelChoices, offersEffort } from '../../shared/lib/models';
import { AccessChip } from './AccessChip';
import { accessChangeText } from './AccessRequest';
import './access-chip.css';
import './browser-pane.css';
import { BrowserPane } from '../../shared/ui/BrowserPane';
import { ArtifactCard, ArtifactPane, artifactImage } from './ArtifactPane';
import './artifact-pane.css';
import { ConnectorsMenu } from './ConnectorsMenu';
import { PluginWidget, connectPlugin } from '../integrations';
import './connectors-menu.css';
import { MemoryLine } from './MemoryLine';
import { Dictation } from './Dictation';
import { useComposerSuggest } from './ComposerSuggest';
import { keptMentions } from './composer-tokens';
import './composer-suggest.css';
import { BackgroundTasks, HelperRow } from './HelperTasks';
import './helper-tasks.css';
import { ModelPicker, PlanChip } from './ChatOptions';
import './chat-options.css';
type Note = { id: string; text: string; createdAt: string };
function tokenCount(value?: number) {
  if (value === undefined) return '—';
  if (value < 1000) return String(value);
  return `${(value / 1000).toFixed(value < 10000 ? 1 : 0).replace(/\.0$/, '')}k`;
}
/** Ideas under a new chat's composer; each fills the box with a prompt to edit. */
const starters = [
  ['Fix a failing test', 'This test fails: ', Terminal],
  ['Pick up a ticket', 'Pick up ticket CVY-', Ticket],
  ['Explain this codebase', 'Explain how this codebase is organised and where to start.', FileText],
  ['Review my changes', 'Review my uncommitted changes and point out anything risky.', FileDiff],
] as const;

function ChatUsage({
  usage,
  context,
}: {
  usage?: Session['modelUsage'];
  context?: Session['contextUsage'];
}) {
  const popover = useDetailsPopover();
  if (!usage) return null;
  const metrics: [string, number | undefined][] = [
    ['Total in', usage.inputTokens],
    ['Out', usage.outputTokens],
    ['Cache read', usage.cachedInputTokens],
  ];
  if (usage.cacheWriteTokens !== undefined) metrics.push(['Cache write', usage.cacheWriteTokens]);
  return (
    <details className="composer-popover usage-popover" ref={popover}>
      <summary aria-label="Model usage" title="Model usage">
        <ChartNoAxesColumn size={17} />
      </summary>
      <div
        className="composer-popover-panel chat-usage"
        aria-label={`Chat model usage across ${countLabel(usage.requests, 'response')}`}
      >
        {context && (
          <span
            title={`Last request: ${context.inputTokens.toLocaleString()} input tokens, as counted by the model provider.${context.compactAtTokens ? ` Older messages are summarized at ${context.compactAtTokens.toLocaleString()} tokens.` : ' The model’s limit is unknown.'}`}
          >
            Last input{' '}
            <strong>
              {tokenCount(context.inputTokens)}
              {context.contextWindow
                ? ` / ${tokenCount(context.contextWindow)} (${Math.round((context.inputTokens / context.contextWindow) * 100)}%)`
                : ''}
            </strong>
          </span>
        )}
        {metrics.map(([label, value]) => (
          <span key={label} title={`${label}: ${value?.toLocaleString() ?? 'not reported'} tokens`}>
            {label} <strong>{tokenCount(value)}</strong>
          </span>
        ))}
      </div>
    </details>
  );
}
type Draft = {
  messages: Note[];
  draft: string;
  attachments: ContextFile[];
  mentions: (ChatMention & { text: string })[];
};
function load(key: string): Draft {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (value && Array.isArray(value.messages) && typeof value.draft === 'string')
      return {
        ...value,
        attachments: Array.isArray(value.attachments) ? value.attachments : [],
        mentions: Array.isArray(value.mentions) ? value.mentions : [],
      };
  } catch {}
  return { messages: [], draft: '', attachments: [], mentions: [] };
}
export function SessionChat({
  sessionId: taskId,
  openTicket,
  openConversation,
  openWorkflowRun,
  openReview,
  openProviders,
  openAgents,
  createTicket,
  headerTarget,
  paneTarget,
  settingsRequest = 0,
}: {
  settingsRequest?: number;
  headerTarget?: HTMLElement | null;
  /** Where the agent's browser shows, beside the chat. */
  paneTarget?: HTMLElement | null;
  sessionId: string;
  openTicket: (id: number) => void;
  openConversation: (id: string) => void;
  openWorkflowRun?: (runId: string) => void;
  openReview: (sessionId: string) => void;
  openProviders: () => void;
  openAgents?: () => void;
  /** Opens New ticket filled in from a message, then links the ticket to this chat. */
  createTicket?: (text: string) => void;
}) {
  const key = `convoy.chat.v1.${taskId}`;
  const [local, setLocal] = useState(() => load(key));
  const { state, error: connectionError, isStale } = useRuntime(taskId);
  const { session, connection } = useSessionStream(
    taskId,
    state?.sessions.find((s) => s.id === String(taskId)),
  );
  const [model, setModel] = useState('');
  const [error, setError] = useState('');
  // The artifact open beside the chat; a newly saved one opens on its own.
  const [shown, setShown] = useState<{ id: string; version?: number }>();
  const lastSaved = useRef<number | undefined>(undefined);
  const savedArtifact = session?.events
    .slice()
    .reverse()
    .find((event) => event.type === 'artifact_saved');
  useEffect(() => {
    if (!session) return;
    const seq = savedArtifact?.seq ?? 0;
    if (lastSaved.current !== undefined && seq > lastSaved.current && savedArtifact?.artifactId)
      setShown({ id: savedArtifact.artifactId });
    lastSaved.current = seq;
  }, [session, savedArtifact]);
  const [copiedSeq, setCopiedSeq] = useTransient<number>();
  const [editing, setEditing] = useState<{ seq: number; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const retry = useRef({ text: '', mode: '', id: '' });
  const owned = owns(session);
  const [attaching, setAttaching] = useState(false);
  const hasInput = !!local.draft.trim() || !!local.attachments.length;
  const resumeId = useRef('');
  const [reviewed, setReviewed] = useState(false);
  const busy =
    session &&
    ['queued', 'running', 'waiting_approval', 'waiting_question'].includes(session.status);
  const workflowManaged =
    !!session?.workflow && !['completed', 'cancelled'].includes(session.flow?.status ?? '');
  const running = !!session?.control?.busy || !!busy;
  const planReady =
    !!session?.planMode &&
    !running &&
    session.events.filter((event) => event.type === 'user' || event.type === 'assistant').at(-1)
      ?.type === 'assistant';
  const turns = session?.events.filter((e) => e.type === 'user' || e.type === 'assistant') ?? [];
  const lastUser = [...turns].reverse().find((e) => e.type === 'user');
  const lastReplySeq = turns.at(-1)?.type === 'assistant' ? turns.at(-1)?.seq : undefined;
  const stopping = !!session?.control?.stopping;
  // A chat with nothing sent yet opens like Claude and ChatGPT: greeting, composer, ideas.
  const fresh =
    !!session && !session.events.some((e) => e.type === 'user') && !session.pendingMessages?.length;
  const canMessage = session?.control?.canMessage ?? !workflowManaged;
  // Like ChatGPT and Claude: change a message you sent, or ask for a new reply, while the agent is quiet.
  const canRewrite = canMessage && !workflowManaged && !running && !stopping && !isStale;
  const stopped =
    !!session &&
    (['interrupted', 'failed', 'paused', 'awaiting_submission'].includes(session.status) ||
      (!!session.pendingMessages?.some((m) => m.held) && !running));
  const canResume = stopped && !running && !stopping && session?.assignment?.state !== 'uncertain';
  // A run says the word every screen uses; a plain chat that has replied is Finished.
  const word = session && sessionRunWord(session);
  const status = stopping
    ? 'Stopping…'
    : word && (word !== 'Done' || session.workflow || session.activeTicketId)
      ? word
      : session?.events.some((e) => e.type === 'assistant')
        ? 'Finished'
        : 'Ready';
  const [viewSession, setViewSession] = useState('all');
  const [controlsOpen, setControlsOpen] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  useEffect(() => {
    if (settingsRequest) setControlsOpen(true);
  }, [settingsRequest]);
  const optionsDialog = useRef<HTMLDialogElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (controlsOpen) optionsDialog.current?.showModal();
    else optionsDialog.current?.close();
  }, [controlsOpen]);
  useEffect(() => {
    const input = composerInput.current;
    if (input) {
      input.style.height = '0px';
      input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    }
  }, [local.draft]);
  const suggest = useComposerSuggest({
    input: composerInput,
    draft: local.draft,
    sessionId: taskId,
    projectId: session?.projectId,
    workspace: !!session?.workspace,
    state,
    skills: session?.effectiveCapabilities?.skills ?? [],
    onPick: (draft, mention) =>
      setLocal((s) => ({ ...s, draft, mentions: mention ? [...s.mentions, mention] : s.mentions })),
  });
  const follow = useRef(true);
  const [newActivity, setNewActivity] = useState(false);
  const visibleActive = viewSession === 'all' || viewSession === session?.currentAgentSessionId;
  const timeline = session
    ? buildTimeline(
        session.events.filter(
          (e) => viewSession === 'all' || !e.agentSessionId || e.agentSessionId === viewSession,
        ),
        visibleActive ? session : { ...session, pending: null },
      )
    : [];
  const timelineTools = timeline.flatMap((item) => (item.kind === 'tools' ? item.tools : []));
  useEffect(() => {
    if (session?.model) setModel(session.model);
  }, [session?.id, session?.model]);
  useEffect(() => {
    if (state) setModel((current) => defaultModel(state, current));
  }, [state]);
  const choices = state ? modelChoices(state) : [];
  // Any connected provider can run a chat, through a model route or the ChatGPT subscription.
  const ready = choices.some((choice) => choice.id === model && choice.ready);
  useEffect(() => setReviewed(false), [session?.interruption?.at]);

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(local));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [key, local]);
  useEffect(() => {
    if (!owned || isStale) return;
    const timer = setInterval(() => {
      void command('heartbeat', { sessionId: taskId }).catch(() => {});
    }, 25000);
    return () => clearInterval(timer);
  }, [owned, isStale, taskId]);
  useEffect(() => {
    const pane = scroll.current;
    if (!pane) return;
    if (follow.current) pane.scrollTop = pane.scrollHeight;
    else setNewActivity(true);
  }, [session?.events.length, session?.partial]);
  async function send(mode: 'queue' | 'interrupt' = 'queue') {
    const text = local.draft.trim();
    if (isStale || !hasInput || attaching || !canMessage || stopping || submitting || !ready)
      return;
    setSubmitting(true);
    setError('');
    follow.current = true;
    setNewActivity(false);
    const attachmentIds = local.attachments.map((f) => f.id);
    const mentions = keptMentions(text, local.mentions);
    const fingerprint = JSON.stringify([text, model, attachmentIds, mentions]);
    if (retry.current.text !== fingerprint || retry.current.mode !== mode)
      retry.current = { text: fingerprint, mode, id: newId() };
    try {
      if (!owned) await command('claim', { sessionId: taskId, label: 'Web chat' });
      await command('sendMessage', {
        sessionId: taskId,
        model,
        text,
        mode,
        attachmentIds,
        ...(mentions.length ? { mentions } : {}),
        requestId: retry.current.id,
      });
      setLocal((s) => ({
        ...s,
        draft: s.draft.trim() === text ? '' : s.draft,
        mentions: s.draft.trim() === text ? [] : s.mentions,
        attachments: s.attachments.filter((f) => !attachmentIds.includes(f.id)),
      }));
      retry.current = { text: '', mode: '', id: '' };
      if (window.matchMedia('(max-width:800px)').matches) setControlsOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }
  async function control(action: RuntimeAction, input: object = {}) {
    if (isStale || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      if (!owned) await command('claim', { sessionId: taskId, label: 'Web chat' });
      await command(action, { sessionId: taskId, ...input });
      if (action === 'resumeSession') resumeId.current = '';
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }
  // After a reply, offer one likely next message in the empty composer; Tab takes it.
  const suggestion =
    !running && lastReplySeq !== undefined && session?.suggestion?.seq === lastReplySeq
      ? session.suggestion.text
      : '';
  const suggested = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (running || lastReplySeq === undefined || !owned || isStale || !ready) return;
    if (session?.suggestion?.seq === lastReplySeq || suggested.current === lastReplySeq) return;
    suggested.current = lastReplySeq;
    command('suggestNext', { sessionId: taskId }).catch(() => {});
  }, [running, lastReplySeq, owned, isStale, ready, session?.suggestion?.seq, taskId]);
  /** Sends one of your messages again, as written or edited, dropping everything after it. */
  async function resend(seq: number, text: string, attachmentIds: string[]) {
    if (isStale || submitting || !ready) return;
    setSubmitting(true);
    setError('');
    follow.current = true;
    try {
      if (!owned) await command('claim', { sessionId: taskId, label: 'Web chat' });
      await command('editMessage', {
        sessionId: taskId,
        seq,
        text,
        model,
        attachmentIds,
        requestId: newId(),
      });
      setEditing(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }
  /** Puts the agent's files and the chat back to just before one of your messages. */
  async function rewindTo(seq: number) {
    if (isStale || submitting) return;
    const confirmed = await confirmAction(
      'Undo the agent’s file changes since this message? The chat goes back to here, and your message returns to the box below.',
      { confirmLabel: 'Restore' },
    );
    if (!confirmed) return;
    setSubmitting(true);
    setError('');
    try {
      if (!owned) await command('claim', { sessionId: taskId, label: 'Web chat' });
      const { result: restored } = await command('rewindChat', { sessionId: taskId, seq });
      setLocal((s) => ({ ...s, draft: restored.text, attachments: restored.attachments }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }
  const shownArtifact = shown && session?.artifacts?.find((item) => item.id === shown.id);
  const shownVersion = shownArtifact && (shown?.version ?? shownArtifact.versions.length);
  /** Turns plan mode off and tells the agent to go ahead with the plan it gave. */
  async function buildPlan() {
    if (isStale || submitting || !ready) return;
    setSubmitting(true);
    setError('');
    follow.current = true;
    try {
      if (!owned) await command('claim', { sessionId: taskId, label: 'Web chat' });
      await command('setChatOptions', { sessionId: taskId, plan: false });
      await command('sendMessage', {
        sessionId: taskId,
        model,
        text: 'Go ahead with the plan.',
        mode: 'queue',
        attachmentIds: [],
        requestId: newId(),
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }
  async function sendBrowser(action: RuntimeAction, input: object = {}) {
    if (!owned) await command('claim', { sessionId: taskId, label: 'Web chat' });
    return command(action, { sessionId: taskId, ...input });
  }
  const headerControls = (
    <div className="chat-header-controls">
      {session && state && (
        <AgentRunBar
          session={session}
          state={state}
          tools={timelineTools}
          status={status}
          running={running}
          stopping={stopping}
          working={submitting}
          compact={Boolean(headerTarget)}
          showStatus={
            running ||
            stopping ||
            stopped ||
            Boolean(
              session.pending ||
              session.pendingQuestion ||
              session.flow?.status === 'waiting_gate' ||
              session.assignment?.state === 'uncertain',
            )
          }
          onStop={() => void control('stop')}
          onReview={() => openReview(taskId)}
        />
      )}
      {session?.helpers && <BackgroundTasks helpers={session.helpers} open={openConversation} />}
      {!headerTarget && (
        <button
          type="button"
          className="chat-options-toggle"
          aria-label="Chat settings"
          title="Chat settings"
          onClick={() => setControlsOpen(true)}
        >
          <SlidersHorizontal size={16} />
        </button>
      )}
    </div>
  );
  return (
    <section className={`session-chat${fresh ? ' is-new' : ''}`} aria-label="Current chat">
      {headerTarget ? createPortal(headerControls, headerTarget) : headerControls}
      {paneTarget &&
        session &&
        (shownArtifact
          ? createPortal(
              <ArtifactPane
                key={shownArtifact.id}
                sessionId={session.id}
                projectId={session.projectId}
                artifact={shownArtifact}
                version={shownVersion ?? shownArtifact.versions.length}
                pick={(version) => setShown({ id: shownArtifact.id, version })}
                close={() => setShown(undefined)}
              />,
              paneTarget,
            )
          : session.browser &&
            createPortal(
              <BrowserPane session={session} working={running} send={sendBrowser} />,
              paneTarget,
            ))}
      <dialog
        ref={optionsDialog}
        className="chat-options-dialog"
        role="dialog"
        aria-label="Chat settings"
        onClose={() => setControlsOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setControlsOpen(false);
        }}
      >
        <header>
          <h2>Chat settings</h2>
          <button
            type="button"
            aria-label="Close chat settings"
            onClick={() => setControlsOpen(false)}
          >
            <X size={18} />
          </button>
        </header>
        {session && state && (
          <SessionControls
            onManageAgents={openAgents}
            session={session}
            state={state}
            inlineChat
            settingsOnly
            openRecovery
            showWorkflowInteraction={false}
            advancedContent={
              <>
                {state?.models.some((value) => value.id === model) && (
                  <div className="runtime-toolbar runtime-info">
                    <button
                      className="secondary"
                      disabled={isStale || submitting || !!busy || !state.auth.connected}
                      onClick={async () => {
                        setSubmitting(true);
                        try {
                          await command('probeModel', { model });
                        } catch (e) {
                          setError(errorMessage(e));
                        } finally {
                          setSubmitting(false);
                        }
                      }}
                    >
                      Test model access
                    </button>
                    <span>
                      {state.modelChecks?.[model]
                        ? `${state.modelChecks[model].available ? 'Available at last check' : 'Last check failed'} · ${formatDateTime(state.modelChecks[model].checkedAt)}`
                        : 'A model test uses a small amount of subscription quota.'}
                    </span>
                  </div>
                )}
                {!!session?.agentSessions?.length && (
                  <label className="runtime-toolbar">
                    Agent chat
                    <Select value={viewSession} onChange={(e) => setViewSession(e.target.value)}>
                      <option value="all">All agent chats</option>
                      {session.agentSessions.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                          {a.id === session.currentAgentSessionId ? ' · active' : ''}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                {!!session?.events.length && (
                  <details className="chat-activity">
                    <summary>Diagnostics</summary>
                    {session.events
                      .filter(
                        (e) =>
                          viewSession === 'all' ||
                          !e.agentSessionId ||
                          e.agentSessionId === viewSession,
                      )
                      .map((e) => (
                        <details className="runtime-event" key={e.seq}>
                          <summary>
                            {e.type.replaceAll('_', ' ')} {e.tool ?? ''}
                          </summary>
                          <pre>{JSON.stringify(e.output ?? e, null, 2)}</pre>
                        </details>
                      ))}
                  </details>
                )}
              </>
            }
            runtimeAvailable={!isStale}
            onOpenTicketMessages={
              session.activeTicketId ? () => openTicket(session.activeTicketId!) : undefined
            }
            onOpenWorkflowRun={openWorkflowRun}
          />
        )}
      </dialog>
      {viewSession !== 'all' && (
        <div className="chat-history-filter">
          Viewing{' '}
          {session?.agentSessions?.find((a) => a.id === viewSession)?.name ?? 'another agent'}
          <button onClick={() => setViewSession('all')}>Show all</button>
        </div>
      )}
      <div
        className="chat-transcript"
        ref={scroll}
        role="log"
        aria-label="Chat messages"
        aria-live="polite"
        aria-relevant="additions"
        onScroll={(e) => {
          const p = e.currentTarget;
          follow.current = p.scrollHeight - p.scrollTop - p.clientHeight < 80;
          if (follow.current) setNewActivity(false);
        }}
      >
        {local.messages.length > 0 && (
          <details className="chat-context">
            <summary>{local.messages.length} earlier local notes · never sent</summary>
            {local.messages.map((m) => (
              <p key={m.id}>{m.text}</p>
            ))}
          </details>
        )}
        {fresh && (
          <div className="chat-empty">
            <h2>What shall we work on?</h2>
          </div>
        )}
        {timeline.map((item) => {
          if (item.kind === 'widget')
            return session ? (
              <PluginWidget
                key={item.key}
                id={`${session.id}:${item.callId}`}
                load={async () =>
                  (await sendBrowser('openPluginWidget', { callId: item.callId }))
                    .result as PluginWidgetPage
                }
                call={async (name, args, confirmed) =>
                  (
                    await sendBrowser('callPluginWidgetTool', {
                      callId: item.callId,
                      name,
                      arguments: args,
                      confirmed,
                    })
                  ).result
                }
                onMessage={(text) => setLocal((s) => ({ ...s, draft: text }))}
              />
            ) : null;
          if (item.kind === 'tools')
            return (
              <ToolGroup
                key={item.key}
                tools={item.tools}
                session={session!}
                working={submitting}
                act={control}
              />
            );
          const e = item.event;
          return ['user', 'assistant', 'assistant_interrupted'].includes(e.type) ? (
            <article className={`chat-message message-${e.type}`} key={e.seq}>
              <div className="chat-message-body">
                <div className="chat-message-meta">
                  {e.type === 'assistant' && <AgentMark id={e.agentSessionId ?? taskId} />}
                  <strong>{e.type === 'user' ? 'You' : agentName(state, taskId)}</strong>
                </div>
                {e.type === 'assistant_interrupted' && <small>Interrupted response</small>}
                {editing?.seq === e.seq ? (
                  <form
                    className="message-edit"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (editing.text.trim())
                        void resend(
                          e.seq,
                          editing.text.trim(),
                          (e.attachments ?? []).map((f) => f.id),
                        );
                    }}
                  >
                    <textarea
                      aria-label="Edit message"
                      value={editing.text}
                      autoFocus
                      onChange={(event) => setEditing({ seq: e.seq, text: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') setEditing(null);
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                    />
                    <div>
                      <button type="button" className="secondary" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                      <button type="submit" disabled={submitting || !editing.text.trim()}>
                        Send
                      </button>
                    </div>
                  </form>
                ) : (
                  e.text && (e.type === 'user' ? <p>{e.text}</p> : <MessageText text={e.text} />)
                )}
                {!!e.attachments?.length && (
                  <AttachmentList sessionId={taskId} files={e.attachments} />
                )}
                <div className="message-actions" hidden={editing?.seq === e.seq}>
                  <button
                    className="message-action"
                    aria-label="Copy message"
                    title="Copy message"
                    onClick={() =>
                      copyText(e.text ?? '').then(
                        () => setCopiedSeq(e.seq),
                        () => setError('Clipboard unavailable.'),
                      )
                    }
                  >
                    {copiedSeq === e.seq ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                  {e.type === 'user' && canRewrite && editing?.seq !== e.seq && (
                    <button
                      className="message-action"
                      aria-label="Edit message"
                      title="Edit"
                      onClick={() => setEditing({ seq: e.seq, text: e.text ?? '' })}
                    >
                      <Pencil size={14} />
                    </button>
                  )}
                  {e.type === 'user' && canRewrite && session?.checkpoints?.[e.seq] && (
                    <button
                      className="message-action"
                      aria-label="Restore files to before this message"
                      title="Restore files to here"
                      onClick={() => void rewindTo(e.seq)}
                    >
                      <Undo2 size={14} />
                    </button>
                  )}
                  {e.seq === lastReplySeq && lastUser && canRewrite && (
                    <button
                      className="message-action"
                      aria-label="Retry"
                      title="Retry"
                      onClick={() =>
                        void resend(
                          lastUser.seq,
                          lastUser.text ?? '',
                          (lastUser.attachments ?? []).map((f) => f.id),
                        )
                      }
                    >
                      <RotateCcw size={14} />
                    </button>
                  )}
                  {createTicket && e.text && (
                    <button
                      className="message-action"
                      aria-label="Create ticket from message"
                      title="Create ticket"
                      onClick={() => createTicket(e.text ?? '')}
                    >
                      <TicketPlus size={14} />
                    </button>
                  )}
                </div>
              </div>
            </article>
          ) : e.type === 'ticket_linked' && e.ticketId ? (
            <div className="inline-ticket" key={e.seq}>
              <button onClick={() => openTicket(e.ticketId!)}>
                CVY-{e.ticketId} ·{' '}
                {state?.tickets.find((t) => t.id === e.ticketId)?.title ?? e.title}
              </button>
            </div>
          ) : e.type === 'artifact_saved' && e.artifactId && e.kind ? (
            <ArtifactCard
              key={e.seq}
              title={e.title ?? 'Artifact'}
              kind={e.kind}
              version={e.version ?? 1}
              image={session && artifactImage(session, e.artifactId, e.version)}
              selected={shown?.id === e.artifactId && shownVersion === e.version}
              open={() => setShown({ id: e.artifactId!, version: e.version })}
            />
          ) : e.type === 'memory_saved' || e.type === 'memory_forgotten' ? (
            <MemoryLine
              key={e.seq}
              text={e.text}
              forgotten={e.type === 'memory_forgotten'}
              projectId={e.projectId}
              memoryId={e.memoryId}
            />
          ) : e.type === 'helper_started' ? (
            (() => {
              const helper = session?.helpers?.find((h) => h.sessionId === e.helperSessionId);
              return helper ? (
                <HelperRow key={e.seq} helper={helper} open={openConversation} />
              ) : null;
            })()
          ) : e.type === 'access_changed' ? (
            <p className="chat-access-change" role="status" key={e.seq}>
              <ShieldCheck size={14} aria-hidden="true" />
              {accessChangeText(e)}
            </p>
          ) : e.type === 'delegation_result' ? (
            <div className="inline-ticket agent-update" key={e.seq}>
              <small>Agent completed delegated work</small>
              <button onClick={() => e.conversationId && openConversation(e.conversationId)}>
                CVY-{e.ticketId} · Agent update
              </button>
              <p>{e.summary}</p>
            </div>
          ) : (
            <p className="chat-execution-error" role="status" key={e.seq}>
              {e.message}
            </p>
          );
        })}
        {visibleActive && session && (
          <InlineQuestion session={session} working={submitting} act={control} />
        )}
        {visibleActive && busy && !session?.pending && !session?.pendingQuestion && (
          <article className="chat-message streaming-message" aria-label="Agent response streaming">
            <div className="chat-message-body">
              <div className="chat-message-meta">
                <AgentMark
                  id={session?.currentAgentSessionId ?? taskId}
                  active={session?.status === 'running'}
                />
                <strong>Convoy</strong>
              </div>
              {session?.partial ? (
                <MessageText text={session.partial} />
              ) : (
                <p>
                  {stopping
                    ? 'Stopping…'
                    : session?.status === 'queued'
                      ? (session.queueReason ?? 'Queued for a runner')
                      : 'Working…'}
                </p>
              )}
            </div>
          </article>
        )}
      </div>
      <div className="chat-composer-area">
        {newActivity && (
          <button
            type="button"
            className="chat-latest"
            onClick={() => {
              follow.current = true;
              setNewActivity(false);
              if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
            }}
          >
            ↓ Latest activity
          </button>
        )}
        {connection === 'reconnecting' && (
          <small className="chat-stream-state" role="status">
            Reconnecting live feed · showing saved state
          </small>
        )}
        {(canResume ||
          session?.assignment?.state === 'uncertain' ||
          (!headerTarget && (running || stopped || workflowManaged))) && (
          <div className="chat-run-status">
            <span role="status">
              <i className={running ? 'working' : ''} />
              {status}
            </span>
            {(running || (workflowManaged && !stopped)) && (
              <button
                type="button"
                className="secondary"
                disabled={isStale || submitting || stopping}
                onClick={() => void control('stop')}
              >
                Stop
              </button>
            )}
            {canResume && (
              <button
                type="button"
                className="secondary"
                disabled={
                  isStale || submitting || (!!session?.interruption?.needsReview && !reviewed)
                }
                onClick={() => {
                  resumeId.current ||= newId();
                  void control('resumeSession', {
                    requestId: resumeId.current,
                    acknowledge: reviewed,
                  });
                }}
              >
                Resume
              </button>
            )}
          </div>
        )}
        {stopped && session?.interruption && (
          <div className="chat-interruption" role="status">
            <p>{session.interruption.reason}</p>
            {session.interruption.lastCompletedTool && (
              <small>Last completed tool: {session.interruption.lastCompletedTool}</small>
            )}
            {session.interruption.needsReview && (
              <label>
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={(e) => {
                    setReviewed(e.target.checked);
                    resumeId.current = '';
                  }}
                />
                I inspected the {session.interruption.tool ?? 'interrupted'} operation and any
                partial effects.
              </label>
            )}
            {session.assignment?.state === 'uncertain' && (
              <p>
                Convoy lost track of the computer this was running on. Check it in Chat settings
                before resuming.
              </p>
            )}
          </div>
        )}
        {!!session?.pendingMessages?.length && (
          <div className="chat-pending" aria-label="Queued messages">
            {session.pendingMessages.map((m) => (
              <div key={m.id}>
                <div>
                  <small>{m.held ? 'Held · resume to send' : 'Queued · next turn'}</small>
                  <p>{m.text}</p>
                  {!!m.attachments?.length && (
                    <AttachmentList sessionId={taskId} files={m.attachments} />
                  )}{' '}
                  {m.reason && m.held && <small>{m.reason}</small>}
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove queued message: ${m.text.slice(0, 40) || m.attachments?.[0]?.name}`}
                  disabled={isStale || submitting}
                  onClick={() => void control('discardMessage', { requestId: m.id })}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
        <span className="sr-only" role="status">
          {copiedSeq !== undefined && 'Message copied'}
        </span>
        {(error || connectionError) && (
          <div className="chat-error" role="alert">
            {error || connectionError}
          </div>
        )}
        {state && !ready && (
          <div className="chat-connection-action" role="status">
            <span>
              {choices.some((choice) => choice.ready)
                ? 'This model’s provider isn’t connected. Choose another model to send messages.'
                : 'Connect a model provider to send messages.'}
            </span>
            <button type="button" className="secondary" onClick={openProviders}>
              Connect a provider
            </button>
          </div>
        )}
        {!canMessage && session && (session.workflow || session.flow) && state && (
          <div className="chat-workflow-action">
            <button
              type="button"
              className="secondary"
              aria-expanded={workflowOpen}
              onClick={() => setWorkflowOpen(!workflowOpen)}
            >
              {workflowOpen ? 'Hide workflow' : 'Review workflow'}
            </button>
            {workflowOpen && (
              <SessionControls
                onManageAgents={openAgents}
                session={session}
                state={state}
                inlineChat
                interactionOnly
                runtimeAvailable={!isStale}
                onOpenTicketMessages={
                  session.activeTicketId ? () => openTicket(session.activeTicketId!) : undefined
                }
                onOpenWorkflowRun={openWorkflowRun}
              />
            )}
          </div>
        )}
        {session && visibleActive && (
          <ApprovalDock
            session={session}
            activity={timelineTools.find((t) => t.approvalId === session.pending?.id)}
            agent={agentName(state, taskId)}
            working={submitting}
            act={control}
            onTellInstead={() => composerInput.current?.focus()}
          />
        )}
        <AttachmentComposer
          sessionId={taskId}
          files={local.attachments}
          onChange={(attachments) => setLocal((s) => ({ ...s, attachments }))}
          onError={setError}
          onBusy={setAttaching}
          disabled={isStale || submitting || stopping || !canMessage}
          workspace={!!session?.workspace}
          menuItems={
            session &&
            ((close) => (
              <button
                type="button"
                aria-pressed={!!session.planMode}
                disabled={isStale || stopping || submitting}
                onClick={() => {
                  close();
                  void control('setChatOptions', { plan: !session.planMode });
                }}
              >
                <ListChecks size={16} /> Plan first
              </button>
            ))
          }
        >
          {(toolbar) => (
            <form
              className="chat-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              {suggest.menu}
              <textarea
                ref={composerInput}
                aria-label="Message"
                placeholder={
                  suggestion && !running
                    ? `${suggestion}   Tab ↹`
                    : `${turns.length ? 'Reply to' : 'Message'} ${agentName(state, taskId)}…`
                }
                value={local.draft}
                maxLength={12000}
                rows={1}
                {...suggest.inputProps}
                onChange={(e) => setLocal((s) => ({ ...s, draft: e.target.value }))}
                onSelect={suggest.track}
                onKeyDown={(e) => {
                  if (suggest.keyDown(e)) return;
                  if (e.key === 'Tab' && !e.shiftKey && suggestion && !local.draft) {
                    e.preventDefault();
                    setLocal((s) => ({ ...s, draft: suggestion }));
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <div className="composer-bottom">
                {toolbar}
                {session && (
                  <ConnectorsMenu
                    session={session}
                    plugins={state?.capabilities?.plugins ?? []}
                    signIns={state?.pluginSignIns ?? {}}
                    disabled={isStale || stopping}
                    onChange={(pluginId, on) => void control('setChatConnector', { pluginId, on })}
                    onConnect={(pluginId, server) =>
                      void connectPlugin(pluginId, server).catch((error) =>
                        setError(errorMessage(error)),
                      )
                    }
                  />
                )}
                {session && (
                  <AccessChip
                    session={session}
                    project={state?.projects.find((value) => value.id === session.projectId)}
                    disabled={isStale || stopping}
                    onChange={(access) => void control('setChatAccess', { access })}
                  />
                )}
                {session && (
                  <PlanChip
                    session={session}
                    planReady={planReady}
                    disabled={isStale || stopping || submitting}
                    onChange={(plan) => void control('setChatOptions', { plan })}
                    onBuild={() => void buildPlan()}
                  />
                )}
                <ChatUsage
                  usage={session?.modelUsage}
                  context={
                    session?.contextUsage?.model === session?.model &&
                    session?.contextUsage?.agentSessionId === session?.currentAgentSessionId
                      ? session?.contextUsage
                      : undefined
                  }
                />
                <ModelPicker
                  choices={choices}
                  model={model}
                  onModel={setModel}
                  modelLocked={running}
                  effort={
                    session && state && offersEffort(state, model)
                      ? (session.reasoningEffort ?? 'low')
                      : undefined
                  }
                  onEffort={(effort) => void control('setChatOptions', { effort })}
                  disabled={isStale || stopping}
                />
                <Dictation
                  draft={local.draft}
                  onDraft={(draft) => setLocal((s) => ({ ...s, draft }))}
                  onError={setError}
                  disabled={isStale || !canMessage}
                />
                {running && hasInput && canMessage && (
                  <button
                    type="button"
                    className="interrupt-send"
                    disabled={isStale || submitting || attaching || stopping || !ready}
                    onClick={() => void send('interrupt')}
                  >
                    Steer now
                  </button>
                )}
                {running && (!hasInput || !canMessage) ? (
                  <button
                    type="button"
                    className="chat-send chat-stop"
                    disabled={isStale || submitting || stopping}
                    aria-label={stopping ? 'Stopping' : 'Stop'}
                    title={stopping ? 'Stopping' : 'Stop'}
                    onClick={() => void control('stop')}
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="chat-send"
                    disabled={
                      !canMessage ||
                      isStale ||
                      !hasInput ||
                      attaching ||
                      stopping ||
                      submitting ||
                      !ready
                    }
                    aria-label={running ? 'Queue message' : 'Send message'}
                    title={
                      !canMessage
                        ? 'Complete the pending workflow action before sending'
                        : running
                          ? 'Queue for the next turn'
                          : 'Send message'
                    }
                  >
                    <ArrowUp size={17} />
                  </button>
                )}
              </div>
            </form>
          )}
        </AttachmentComposer>
        {fresh ? (
          <div className="chat-starters" aria-label="Ideas to start with">
            {starters.map(([label, prompt, Icon]) => (
              <button
                key={label}
                type="button"
                disabled={isStale || !canMessage}
                onClick={() => {
                  setLocal((s) => ({ ...s, draft: prompt }));
                  composerInput.current?.focus();
                }}
              >
                <Icon size={15} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        ) : (
          <p className="chat-footnote">
            {agentName(state, taskId)} can make mistakes. Check its changes before you merge.
          </p>
        )}
        {storageError && (
          <div className="chat-disclaimer" role="status">
            This browser can’t save drafts, so an unsent message is lost if you leave.
          </div>
        )}
      </div>
    </section>
  );
}
