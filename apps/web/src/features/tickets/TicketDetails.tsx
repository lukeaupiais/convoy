import { reviewReached } from '../../shared/lib/review-reached';
import { writableTicketStatuses } from '../integrations';
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import {
  ArrowLeft,
  FileText,
  Paperclip,
  Pencil,
  Plus,
  ExternalLink,
  ChevronDown,
  RefreshCw,
  Link2,
  Workflow,
  X,
} from 'lucide-react';
import {
  command,
  owns,
  type ContextFile,
  type RuntimeState,
  type RuntimeAction,
  type Session,
  type Ticket,
  type TicketScalar,
} from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';
import { PlacementEditor } from '../projects';
import { WorkflowArtifactContent as MarkdownDocument } from '../workflows';
import {
  WorkflowRunInteraction,
  hasRunPage,
  requiredGateActivityTarget,
  workflowHumanTaskActions,
} from '../workflows';
import { ticketWorkflowActions } from './workflow-actions';
import { HandToAgent, TicketAssignee } from './TicketAssignee';
import {
  TicketLabelField,
  TicketPriorityField,
  TicketReviewerField,
  TicketStatusField,
} from './TicketPropertyFields';
import { TicketPlanningFields } from './TicketPlanningFields';
import { TicketRunSteps } from './TicketRunSteps';
import {
  clearSubmittedTicketReplyDraft,
  forgetTicketReplyRequestId,
  getTicketThreadConnectionSelection,
  selectTicketReplies,
  selectTicketThread,
  setTicketReplyDraft,
  setTicketThreadConnectionSelection,
  ticketReplyDraftKey,
  ticketReplyRequestId,
  ticketThreadScopeKey,
  useTicketReplyDraft,
} from './ticket-thread-state';
import { TicketExecution } from './TicketExecution';
import { InlineTicketDescription, InlineTicketTitle } from './TicketInlineEdit';
import { inlineTextEditable, type InlineTextPatch } from './ticket-inline-edit';
import { columnColor, sourceOwnsBoardField } from '../board';
import { PresenceNote } from '../../shared/ui/PresenceStack';
import { TicketProductionLinks } from './TicketProductionLinks';
import { TicketPullRequests } from './TicketPullRequests';
import { TicketChats } from './TicketChats';
import { PluginPanels } from '../integrations';
import { TicketSubTasks } from './TicketSubTasks';
import { TicketCommentBox, TicketTimeline } from './TicketTimeline';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { assigneeName } from './ticket-assignee';
import { activityActorName, relativeTime } from './ticket-activity';
import { ticketStatusPlacement } from './ticket-status';
import './ticket-details.css';
import './ticket-workspace.css';
import { formatDateTime } from '../../shared/lib/time';
import { errorMessage } from '../../shared/lib/error';
import { scalarLabel } from '../../shared/lib/display-value';
import { sessionRunWord, type RunWord as RunWordValue } from '../../shared/lib/run-state';
import { RunWord } from '../../shared/ui/RunWord';

const fileUrl = (ticketId: number, file: ContextFile) =>
  `/api/tickets/${ticketId}/attachments/${file.id}`;
const fileSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.ceil(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function TicketFiles({
  ticket,
  editing,
  runtimeAvailable,
  revisionChanged,
  attachInput,
}: {
  ticket: Ticket;
  editing: boolean;
  runtimeAvailable: boolean;
  revisionChanged: (revision: number) => void;
  /** The file picker that the ticket's Attach button opens. */
  attachInput?: RefObject<HTMLInputElement | null>;
}) {
  const ownInput = useRef<HTMLInputElement>(null);
  const input = attachInput ?? ownInput;
  const [preview, setPreview] = useState<ContextFile | null>(null);
  const previewOpener = useRef<HTMLElement | null>(null);
  function openPreview(file: ContextFile) {
    previewOpener.current = document.activeElement as HTMLElement | null;
    setPreview(file);
  }
  function closePreview() {
    setPreview(null);
    requestAnimationFrame(() => previewOpener.current?.focus());
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(ticket.revision);
  useEffect(() => setRevision(ticket.revision), [ticket.revision]);
  const files = ticket.attachments ?? [];
  async function upload(selected: FileList | null) {
    if (!selected?.length || busy || !runtimeAvailable) return;
    setBusy(true);
    setError('');
    let nextRevision = revision;
    try {
      for (const file of Array.from(selected)) {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(new Error(`Couldn’t read ${file.name}.`));
          reader.readAsDataURL(file);
        });
        const response = await command('attachTicketFile', {
          taskId: ticket.id,
          revision: nextRevision,
          name: file.name,
          mime: file.type || 'text/plain',
          data,
        });
        nextRevision = response.result.revision;
      }
      setRevision(nextRevision);
      revisionChanged(nextRevision);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }
  async function remove(file: ContextFile) {
    if (busy || !runtimeAvailable) return;
    if (!(await confirmAction(`Remove ${file.name} from this ticket?`, { confirmLabel: 'Remove' })))
      return;
    setBusy(true);
    setError('');
    try {
      const response = await command('removeTicketFile', {
        taskId: ticket.id,
        revision,
        attachmentId: file.id,
      });
      setRevision(response.result.revision);
      revisionChanged(response.result.revision);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  const picker = (
    <input
      ref={input}
      hidden
      type="file"
      multiple
      onChange={(event) => void upload(event.target.files)}
    />
  );
  if (!editing && !files.length) return attachInput ? picker : null;
  return (
    <section className="ticket-files" aria-label="Attachments">
      {picker}
      <h3>Attachments</h3>
      <div className="ticket-file-list">
        {files.map((file) => (
          <div className="ticket-file" key={file.id}>
            <button type="button" onClick={() => openPreview(file)}>
              {file.mime.startsWith('image/') ? (
                <img src={fileUrl(ticket.id, file)} alt="" />
              ) : (
                <FileText size={16} />
              )}
              <span>
                <strong>{file.name}</strong>
                <small>{fileSize(file.size)}</small>
              </span>
            </button>
            {editing && (
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                disabled={busy || !runtimeAvailable}
                onClick={() => void remove(file)}
              >
                <X size={13} />
              </button>
            )}
          </div>
        ))}
      </div>
      {editing && (
        <button
          type="button"
          className="ticket-attach"
          disabled={busy || !runtimeAvailable}
          onClick={() => input.current?.click()}
        >
          <Paperclip size={14} /> {busy ? 'Adding…' : 'Add files'}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <div
          className="ticket-file-preview"
          role="dialog"
          aria-modal="true"
          aria-label={preview.name}
          onClick={(event) => {
            if (event.target === event.currentTarget) closePreview();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            closePreview();
          }}
        >
          <section>
            <header>
              <strong>{preview.name}</strong>
              <a href={fileUrl(ticket.id, preview)} download={preview.name}>
                Download
              </a>
              <button aria-label="Close preview" autoFocus onClick={closePreview}>
                <X size={15} />
              </button>
            </header>
            {preview.mime.startsWith('image/') ? (
              <img src={fileUrl(ticket.id, preview)} alt={preview.name} />
            ) : (
              <iframe title={preview.name} src={fileUrl(ticket.id, preview)} />
            )}
          </section>
        </div>
      )}
    </section>
  );
}

/** "9m ago", or "just now". */
function ago(at: string) {
  const time = relativeTime(at, Date.now());
  return time === 'now' ? 'just now' : `${time} ago`;
}

/** A pull request's state in a word, as GitHub says it. */
const pullRequestWord = (pull: { state: string; draft: boolean }) =>
  pull.state === 'open' && pull.draft ? 'draft' : pull.state;

/** Beside the run's word: what it waits on when it needs you, else the workflow's name. */
function ticketRunDetail(session: Session, word: RunWordValue, workflowName: string) {
  if (word !== 'Needs you' && word !== 'Failed') return workflowName;
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  return (
    session.queueReason?.split(/(?<=\.) /)[0].replace(/\.$/, '') ??
    nodes.find((node) => node.id === session.flow?.nodeId)?.name ??
    workflowName
  );
}

export function TicketDetails({
  state,
  ticket,
  runtimeAvailable = true,
  onSelectTicket,
  onOpenWorkflowRun,
  onOpenReview,
  onOpenConversation,
}: {
  state: RuntimeState;
  ticket: Ticket;
  runtimeAvailable?: boolean;
  onSelectTicket: (id: number) => void;
  onOpenWorkflowRun?: (runId: string) => void;
  /** Opens the review page for an agent's session or a linked pull request. */
  onOpenReview?: (reviewId: string) => void;
  /** Opens a chat this ticket is linked to. */
  onOpenConversation?: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  // Edit fields swaps the ticket for a form: focus its first property, and return to
  // Edit fields when the form closes.
  const editForm = useRef<HTMLFormElement>(null);
  const editOpened = useRef(false);
  useEffect(() => {
    if (editing) {
      editOpened.current = true;
      editForm.current
        ?.querySelector<HTMLElement>(
          '.ticket-property-grid :is(button, input, select, textarea):not([tabindex="-1"])',
        )
        ?.focus();
    } else if (editOpened.current) {
      editOpened.current = false;
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>('.ticket-more-fields .ticket-add-field')?.focus();
    }
  }, [editing]);
  const [activePanel, setActivePanel] = useState<'overview' | 'workflow'>('overview');
  const [addingSubTask, setAddingSubTask] = useState(false);
  const [moreFieldsOpen, setMoreFieldsOpen] = useState(false);
  const attachInput = useRef<HTMLInputElement>(null);
  const [recovering, setRecovering] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(ticket.revision);
  const [customFields, setCustomFields] = useState<Record<string, TicketScalar>>(() => ({
    ...(ticket.customFields ?? {}),
  }));
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldValue, setNewFieldValue] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [remoteIssueId, setRemoteIssueId] = useState('');
  const [relatedTicketId, setRelatedTicketId] = useState('');
  const [showRelatedEditor, setShowRelatedEditor] = useState(false);
  // Opened from Link ticket, the related ticket editor takes focus; when it closes, focus goes
  // to its Add button, or back to Link ticket when the section goes away.
  const relatedOpened = useRef(false);
  useEffect(() => {
    if (showRelatedEditor) {
      if (relatedOpened.current) return;
      relatedOpened.current = true;
      document
        .querySelector<HTMLElement>(
          `#related-ticket-editor-${ticket.id} .ticket-relation-form :is(button, input, select, textarea):not([tabindex="-1"])`,
        )
        ?.focus();
    } else if (relatedOpened.current) {
      relatedOpened.current = false;
      if (document.activeElement === document.body)
        (
          document.querySelector<HTMLElement>('.ticket-add-relation') ??
          document.querySelector<HTMLElement>('.ticket-quick-actions button:nth-child(2)')
        )?.focus();
    }
  }, [showRelatedEditor, ticket.id]);
  const [relatedMode, setRelatedMode] = useState<'existing' | 'new'>('existing');
  const [relatedTitle, setRelatedTitle] = useState('');
  const [relatedBoardId, setRelatedBoardId] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [replyBusyScopes, setReplyBusyScopes] = useState<Set<string>>(() => new Set());
  const replyAttempts = useRef(new Map<string, number>());
  const [showReplyComposer, setShowReplyComposer] = useState(false);
  const [dismissedReplyDraft, setDismissedReplyDraft] = useState('');
  const initialThreadConnectionId =
    ticket.externalLinks?.find((link) => {
      const connection = state.ticketConnections?.find((source) => source.id === link.connectionId);
      return (
        connection?.enabled &&
        (connection.capabilities?.threadRead || connection.capabilities?.reply)
      );
    })?.connectionId ?? '';
  const ticketScopeKey = ticketThreadScopeKey(state.deployment?.id, state.activeContext, ticket.id);
  const [, forceThreadSelectionRender] = useState(0);
  const selectedThreadConnectionId = getTicketThreadConnectionSelection(
    ticketScopeKey,
    initialThreadConnectionId,
  );
  const chooseThreadConnection = (connectionId: string) => {
    setTicketThreadConnectionSelection(ticketScopeKey, connectionId);
    forceThreadSelectionRender((version) => version + 1);
  };
  const ticketScopeRef = useRef(ticketScopeKey);
  ticketScopeRef.current = ticketScopeKey;
  const [workflowWorking, setWorkflowWorking] = useState(false);
  const [workflowError, setWorkflowError] = useState('');
  const related = (state.ticketRelations ?? []).flatMap((relation) => {
    const otherId =
      relation.sourceTicketId === ticket.id
        ? relation.targetTicketId
        : relation.targetTicketId === ticket.id
          ? relation.sourceTicketId
          : null;
    const other = state.tickets.find((value) => value.id === otherId);
    return other ? [{ relation, other }] : [];
  });
  const availableRelatedTickets = state.tickets.filter(
    (value) =>
      value.id !== ticket.id &&
      value.projectId === ticket.projectId &&
      !related.some((item) => item.other.id === value.id),
  );
  const projectBoards = state.boards.filter(
    (board) =>
      board.projectIds.includes(ticket.projectId) &&
      (!board.filters.origins?.length || board.filters.origins.includes('convoy')),
  );
  const threadSources = (ticket.externalLinks ?? []).flatMap((link) => {
    const connection = state.ticketConnections?.find((source) => source.id === link.connectionId);
    return connection?.enabled &&
      (connection.capabilities?.threadRead || connection.capabilities?.reply)
      ? [{ link, connection }]
      : [];
  });
  const selectedThreadConnectionIdForView = selectedThreadConnectionId;
  const selectedThreadSource = (ticket.externalLinks ?? []).find(
    (link) => link.connectionId === selectedThreadConnectionIdForView,
  );
  const selectedThreadConnection = state.ticketConnections?.find(
    (source) => source.id === selectedThreadConnectionIdForView,
  );
  const thread = selectedThreadConnectionIdForView
    ? selectTicketThread(state.ticketThreads ?? [], ticket.id, selectedThreadConnectionIdForView)
    : undefined;
  const replies = selectedThreadConnectionIdForView
    ? selectTicketReplies(state.ticketReplies ?? [], ticket.id, selectedThreadConnectionIdForView)
    : [];
  const uncertainReply = replies.find((value) =>
    ['pending', 'outcome-unknown'].includes(value.status),
  );
  const canReadThread = Boolean(
    selectedThreadSource &&
    selectedThreadConnection?.enabled &&
    selectedThreadConnection.capabilities?.threadRead,
  );
  const canReply = Boolean(
    selectedThreadSource &&
    selectedThreadConnection?.enabled &&
    selectedThreadConnection.capabilities?.reply,
  );
  const sourceLink = ticket.externalLinks?.[0];
  const sourceName = sourceLink
    ? (state.ticketConnections?.find((source) => source.id === sourceLink.connectionId)?.name ??
      sourceLink.provider)
    : undefined;
  const hasActivity = Boolean(
    threadSources.length ||
    selectedThreadConnectionIdForView ||
    thread?.messages.length ||
    replies.length,
  );
  const draftKey = ticketReplyDraftKey(
    state.deployment?.id,
    state.activeContext,
    ticket.id,
    selectedThreadConnectionIdForView,
  );
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const replyDraft = useTicketReplyDraft(draftKey);
  const replyComposerOpen =
    showReplyComposer || (!!replyDraft.text && dismissedReplyDraft !== draftKey);
  const replyBusy = replyBusyScopes.has(draftKey);
  const descriptionIsLong =
    ticket.description.length > 480 || ticket.description.split(/\r?\n/).length > 8;
  const statusBoards = state.boards.filter((board) =>
    board.tickets.some((placement) => placement.ticketId === ticket.id),
  );
  const writableStatuses = writableTicketStatuses(ticket, state.ticketConnections ?? []);
  const statusChoices = [
    ...new Set([
      ...(writableStatuses ??
        statusBoards.flatMap((board) =>
          board.columns.map((column) => column.value ?? column.name),
        )),
      ticket.status,
    ]),
  ];
  const sourceOwnsStatus = writableStatuses !== null && writableStatuses.length === 0;
  const statusPlacement = ticketStatusPlacement(ticket, state.boards);
  const members = (state.projectMembers ?? []).filter(
    (member) => member.projectId === ticket.projectId,
  );
  const statusColumnLocked =
    !!statusPlacement && !!sourceOwnsBoardField(statusPlacement.board, ticket, state);
  const availableConnections = (state.ticketConnections ?? []).filter(
    (connection) =>
      connection.enabled &&
      connection.organizationId ===
        state.projects.find((project) => project.id === ticket.projectId)?.organizationId &&
      state.boards.some(
        (board) =>
          board.projectIds.includes(ticket.projectId) &&
          board.destinationConnectionIds?.includes(connection.id),
      ),
  );
  const hasDetails = Boolean(
    ticket.externalLinks?.length || ticket.externalPublish || availableConnections.length,
  );
  const session = state.sessions.find(
    (value) => value.id === ticket.executionSessionId && value.activeTicketId === ticket.id,
  );
  // The run's own chat, where its agent's browser shows full size.
  const runChat = session && state.conversations?.find((value) => value.sessionId === session.id);
  const runHoldsTicket =
    !!session?.flow && !['completed', 'cancelled'].includes(session.flow.status);
  const assignedAgent = ticket.assignee?.kind === 'agent';
  const pullRequests = (state.pullRequests ?? [])
    .filter((pull) => pull.ticketId === ticket.id)
    .sort((a, b) => Number(b.state === 'open') - Number(a.state === 'open'));
  const pullRequest = pullRequests[0];
  const activity = (state.ticketActivity ?? []).filter((entry) => entry.ticketId === ticket.id);
  const created = activity.find((entry) => entry.kind === 'created');
  const lastChange = activity.at(-1);
  const activityNames = {
    currentUserId: state.currentUser?.id,
    userName: (id: string) => members.find((member) => member.userId === id)?.displayName,
  };
  const approvalTargetNodeId = session
    ? requiredGateActivityTarget(session, state.workflowActivities)
    : undefined;
  const preparedActivityReservation =
    session?.flow &&
    state.workflowRuns
      ?.find((run) => run.id === session.flow?.id)
      ?.activityReservations?.find(
        (value) =>
          value.gateNodeId === session.flow?.nodeId &&
          value.gateInstance === session.flow?.instance &&
          value.targetNodeId === approvalTargetNodeId &&
          !value.consumedAt,
      );
  const syncNeedsReview = Boolean(
    ticket.externalPublish || ticket.externalLinks?.some((link) => link.syncState === 'error'),
  );
  useEffect(() => {
    if (!editing) setRevision(ticket.revision);
  }, [ticket.revision, editing]);
  useEffect(() => setDescriptionExpanded(false), [ticket.id, ticket.description]);
  useEffect(() => {
    if (!getTicketThreadConnectionSelection(ticketScopeKey) && threadSources.length)
      setTicketThreadConnectionSelection(
        ticketScopeKey,
        selectedThreadConnectionId || threadSources[0].link.connectionId,
      );
  }, [
    ticketScopeKey,
    selectedThreadConnectionId,
    threadSources.map(({ link }) => link.connectionId).join('|'),
  ]);
  useEffect(() => {
    if (!session || !owns(session) || !runtimeAvailable || recovering) return;
    const timer = setInterval(
      () => void command('heartbeat', { sessionId: session.id }).catch(() => {}),
      25000,
    );
    return () => clearInterval(timer);
  }, [session?.id, session?.lease?.client, runtimeAvailable, recovering]);
  async function actWorkflow(action: RuntimeAction, input: object = {}): Promise<boolean> {
    if (!session || workflowWorking || !runtimeAvailable) return false;
    setWorkflowWorking(true);
    setWorkflowError('');
    try {
      if (!owns(session))
        await command('claim', { sessionId: session.id, label: 'Ticket workflow' });
      await command(action, { sessionId: session.id, ...input });
      return true;
    } catch (error) {
      setWorkflowError(errorMessage(error));
      return false;
    } finally {
      setWorkflowWorking(false);
    }
  }
  async function reconcileReply(
    input: { requestId: string; remoteId?: string; confirmNotPosted?: true },
    successMessage: string,
  ) {
    if (!runtimeAvailable) return;
    const scopedKey = draftKey;
    const attempt = (replyAttempts.current.get(scopedKey) ?? 0) + 1;
    replyAttempts.current.set(scopedKey, attempt);
    setReplyBusyScopes((scopes) => new Set(scopes).add(scopedKey));
    try {
      await command('reconcileExternalTicketReply', input);
      if (draftKeyRef.current === scopedKey) setMessage(successMessage);
    } catch (error) {
      if (draftKeyRef.current === scopedKey) setError(errorMessage(error));
    } finally {
      if (replyAttempts.current.get(scopedKey) === attempt) {
        replyAttempts.current.delete(scopedKey);
        setReplyBusyScopes((scopes) => {
          const next = new Set(scopes);
          next.delete(scopedKey);
          return next;
        });
      }
    }
  }
  async function saveContent(patch: InlineTextPatch) {
    if (!runtimeAvailable) return false;
    setMessage('');
    setError('');
    try {
      const response = await command('updateTicket', { taskId: ticket.id, revision, patch });
      setRevision(response.result.revision);
      return true;
    } catch (reason) {
      setError(errorMessage(reason));
      return false;
    }
  }
  const patchField = (key: string, value: TicketScalar) =>
    setCustomFields((fields) => ({ ...fields, [key]: value }));
  function removeField(key: string) {
    setCustomFields((fields) => {
      const next = { ...fields };
      delete next[key];
      return next;
    });
  }
  function addField() {
    const key = newFieldName.trim();
    if (!key || !/^[\w-]{1,80}$/.test(key) || Object.hasOwn(customFields, key)) {
      setFieldError(
        !key
          ? 'Enter a field name.'
          : 'Use a unique name with letters, numbers, hyphens or underscores.',
      );
      return;
    }
    patchField(key, newFieldValue);
    setNewFieldName('');
    setNewFieldValue('');
    setFieldError('');
  }
  const descriptionContent = (
    <>
      <div
        id={`ticket-description-${ticket.id}`}
        className={
          descriptionIsLong && !descriptionExpanded ? 'ticket-description-collapsed' : undefined
        }
      >
        <MarkdownDocument text={ticket.description} />
      </div>
      {descriptionIsLong && (
        <button
          type="button"
          className="ticket-description-toggle"
          aria-controls={`ticket-description-${ticket.id}`}
          aria-expanded={descriptionExpanded}
          onClick={() => setDescriptionExpanded((value) => !value)}
        >
          {descriptionExpanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  );
  if (!editing)
    return (
      <section className="ticket-summary ticket-workspace">
        {message && (
          <p className="ticket-feedback" role="status">
            {message}
          </p>
        )}
        {error && !editing && (
          <p className="ticket-feedback" role="alert">
            {error}
          </p>
        )}
        <div className="ticket-layout">
          <header className="ticket-titlebar">
            <InlineTicketTitle
              ticket={ticket}
              editable={runtimeAvailable && inlineTextEditable(ticket, 'title')}
              save={saveContent}
            />
            <div className="ticket-quick-actions">
              <button
                type="button"
                disabled={!runtimeAvailable}
                onClick={() => {
                  setActivePanel('overview');
                  setAddingSubTask(true);
                }}
              >
                <Plus size={14} aria-hidden="true" /> Sub-task
              </button>
              <button
                type="button"
                disabled={!runtimeAvailable}
                onClick={() => setShowRelatedEditor(true)}
              >
                <Link2 size={14} aria-hidden="true" /> Link ticket
              </button>
              <button
                type="button"
                disabled={!runtimeAvailable}
                onClick={() => attachInput.current?.click()}
              >
                <Paperclip size={14} aria-hidden="true" /> Attach
              </button>
            </div>
          </header>
          <div className="ticket-content">
            {session?.flow && (
              <div
                className="ticket-tabs"
                role="tablist"
                aria-label="Ticket views"
                onKeyDown={(event) => {
                  const buttons = Array.from(
                    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
                  );
                  const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
                  const next =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? buttons.length - 1
                        : event.key === 'ArrowRight'
                          ? (current + 1) % buttons.length
                          : event.key === 'ArrowLeft'
                            ? (current - 1 + buttons.length) % buttons.length
                            : -1;
                  if (next < 0) return;
                  event.preventDefault();
                  buttons[next]?.click();
                  buttons[next]?.focus();
                }}
              >
                <button
                  type="button"
                  role="tab"
                  id={`ticket-overview-tab-${ticket.id}`}
                  aria-controls={`ticket-overview-panel-${ticket.id}`}
                  aria-selected={activePanel === 'overview'}
                  tabIndex={activePanel === 'overview' ? 0 : -1}
                  onClick={() => setActivePanel('overview')}
                >
                  <FileText size={14} aria-hidden="true" /> Overview
                </button>
                <button
                  type="button"
                  role="tab"
                  id={`ticket-workflow-tab-${ticket.id}`}
                  aria-controls={`ticket-workflow-panel-${ticket.id}`}
                  aria-selected={activePanel === 'workflow'}
                  tabIndex={activePanel === 'workflow' ? 0 : -1}
                  onClick={() => setActivePanel('workflow')}
                >
                  <Workflow size={14} aria-hidden="true" /> Workflow
                  {['Needs you', 'Failed'].includes(sessionRunWord(session)) && (
                    <span className="ticket-attention-dot" title={sessionRunWord(session)}>
                      <span className="sr-only">{sessionRunWord(session)}</span>
                    </span>
                  )}
                </button>
              </div>
            )}
            <section
              className="ticket-panel ticket-overview-panel"
              id={`ticket-overview-panel-${ticket.id}`}
              role={session?.flow ? 'tabpanel' : undefined}
              aria-labelledby={session?.flow ? `ticket-overview-tab-${ticket.id}` : undefined}
              hidden={!!session?.flow && activePanel !== 'overview'}
            >
              <section className="ticket-record-content" aria-label="Ticket description">
                <h3>Description</h3>
                <InlineTicketDescription
                  ticket={ticket}
                  editable={runtimeAvailable && inlineTextEditable(ticket, 'description')}
                  save={saveContent}
                >
                  {descriptionContent}
                </InlineTicketDescription>
                <PresenceNote
                  names={(state.presence ?? [])
                    .filter(
                      (entry) => entry.ticketId === ticket.id && entry.editing === 'description',
                    )
                    .map((entry) => entry.displayName)}
                  doing="editing the description"
                />
              </section>
              <TicketSubTasks
                state={state}
                ticket={ticket}
                runtimeAvailable={runtimeAvailable}
                onSelectTicket={onSelectTicket}
                adding={addingSubTask}
                onAddingChange={setAddingSubTask}
              />
              {/* Attachments belong to the description, so they sit above the activity. */}
              <TicketFiles
                ticket={ticket}
                editing={false}
                runtimeAvailable={runtimeAvailable}
                revisionChanged={setRevision}
                attachInput={attachInput}
              />
              <TicketPullRequests
                state={state}
                ticket={ticket}
                runtimeAvailable={runtimeAvailable}
                openReview={onOpenReview}
              />
              <TicketChats state={state} ticket={ticket} openConversation={onOpenConversation} />
              <TicketProductionLinks state={state} ticket={ticket} />
              <PluginPanels
                state={state}
                projectId={ticket.projectId}
                place={{ ticketId: ticket.id }}
              />
              <TicketTimeline
                state={state}
                ticket={ticket}
                runtimeAvailable={runtimeAvailable}
                onError={setMessage}
              />
              {hasActivity && (
                <section
                  id={`ticket-messages-${ticket.id}`}
                  className="ticket-activity"
                  aria-label="Ticket messages"
                  tabIndex={-1}
                >
                  <div className="ticket-section-heading">
                    <h3>Conversation</h3>
                    <div className="ticket-activity-actions">
                      {(threadSources.length > 1 ||
                        (selectedThreadConnectionIdForView &&
                          !threadSources.some(
                            ({ link }) => link.connectionId === selectedThreadConnectionIdForView,
                          ))) && (
                        <label className="ticket-thread-selector">
                          <span>Connection</span>
                          <Select
                            value={selectedThreadConnectionIdForView}
                            onChange={(event) => chooseThreadConnection(event.target.value)}
                          >
                            {selectedThreadConnectionIdForView &&
                              !threadSources.some(
                                ({ link }) =>
                                  link.connectionId === selectedThreadConnectionIdForView,
                              ) && (
                                <option value={selectedThreadConnectionIdForView}>
                                  {selectedThreadConnection?.name ??
                                    selectedThreadSource?.provider ??
                                    selectedThreadConnectionIdForView}{' '}
                                  · unavailable
                                </option>
                              )}
                            {threadSources.map(({ link, connection }) => (
                              <option key={link.connectionId} value={link.connectionId}>
                                {connection.name}
                              </option>
                            ))}
                          </Select>
                        </label>
                      )}
                      {canReadThread && (
                        <button
                          className="ticket-icon-action"
                          aria-label="Refresh messages"
                          title="Refresh messages"
                          disabled={replyBusy || !runtimeAvailable}
                          onClick={async () => {
                            try {
                              await command('syncExternalTicketThread', {
                                ticketId: ticket.id,
                                connectionId: selectedThreadConnectionIdForView,
                              });
                              setError('');
                              setMessage('Messages refreshed.');
                            } catch (error) {
                              setError(errorMessage(error));
                            }
                          }}
                        >
                          <RefreshCw size={14} aria-hidden="true" />
                        </button>
                      )}
                      {canReply && replyComposerOpen && (
                        <button
                          className="secondary"
                          disabled={!runtimeAvailable}
                          onClick={() => {
                            setShowReplyComposer(false);
                            setDismissedReplyDraft(draftKey);
                          }}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  {!canReadThread && thread?.messages.length ? (
                    <p role="status">Connection unavailable. Showing saved messages.</p>
                  ) : null}
                  {thread?.messages.map((entry) => (
                    <article className="ticket-message" key={entry.remoteId}>
                      <div>
                        <strong>{entry.authorRole}</strong>
                        <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
                        {entry.deliveryStatus && (
                          <span>
                            {entry.deliveryStatus[0].toUpperCase() + entry.deliveryStatus.slice(1)}
                          </span>
                        )}
                      </div>
                      <p>{entry.body}</p>
                    </article>
                  ))}
                  {replies
                    .filter(
                      (reply) =>
                        !thread?.messages.some((entry) => entry.remoteId === reply.remoteId),
                    )
                    .map((reply) => (
                      <article className="ticket-message" key={reply.id}>
                        <div>
                          <strong>Reply</strong>
                          {reply.createdAt && (
                            <time dateTime={reply.createdAt}>
                              {formatDateTime(reply.createdAt)}
                            </time>
                          )}
                          <span>{reply.deliveryStatus ?? reply.status}</span>
                        </div>
                        <p>{reply.body}</p>
                      </article>
                    ))}
                  {!thread?.messages.length && !replies.length && !canReply && (
                    <p className="ticket-empty">
                      {thread ? 'No messages yet.' : 'Messages not loaded.'}
                    </p>
                  )}
                  {canReply && !replyComposerOpen && (
                    <button
                      className="ticket-reply-launcher"
                      disabled={!runtimeAvailable}
                      onClick={() => {
                        setShowReplyComposer(true);
                        requestAnimationFrame(() =>
                          document
                            .querySelector<HTMLTextAreaElement>(
                              `#ticket-messages-${ticket.id} textarea`,
                            )
                            ?.focus(),
                        );
                      }}
                    >
                      <Pencil size={14} aria-hidden="true" />{' '}
                      {replyDraft.text ? 'Continue draft…' : 'Write a reply…'}
                    </button>
                  )}
                  {selectedThreadConnectionIdForView &&
                    (canReply || replyDraft.text) &&
                    replyComposerOpen && (
                      <div className="ticket-reply-composer">
                        <p className="ticket-reply-destination">
                          {canReply
                            ? `Sending through ${selectedThreadConnection?.name ?? 'Unavailable connection'}${(selectedThreadSource?.remoteKey ?? selectedThreadSource?.remoteId) ? ` · ${selectedThreadSource?.remoteKey ?? selectedThreadSource?.remoteId}` : ''}`
                            : `Connection unavailable${(selectedThreadConnection?.name ?? selectedThreadSource?.remoteKey) ? ` · ${selectedThreadConnection?.name ?? selectedThreadSource?.remoteKey}` : ''}`}
                        </p>
                        <textarea
                          aria-label="Reply"
                          placeholder="Write a reply…"
                          value={replyDraft.text}
                          disabled={!canReply}
                          onChange={(event) => setTicketReplyDraft(draftKey, event.target.value)}
                          maxLength={12000}
                          rows={4}
                        />
                        <button
                          className="secondary"
                          disabled={
                            !runtimeAvailable ||
                            !canReply ||
                            replyBusy ||
                            !replyDraft.text.trim() ||
                            Boolean(uncertainReply)
                          }
                          onClick={async () => {
                            const submitted = replyDraft;
                            const submittedText = submitted.text.trim();
                            const submittedKey = draftKey;
                            const connectionId = selectedThreadConnectionIdForView;
                            const attempt = (replyAttempts.current.get(submittedKey) ?? 0) + 1;
                            replyAttempts.current.set(submittedKey, attempt);
                            setReplyBusyScopes((scopes) => new Set(scopes).add(submittedKey));
                            try {
                              await command('postExternalTicketReply', {
                                requestId: ticketReplyRequestId(submittedKey, submitted.version),
                                ticketId: ticket.id,
                                connectionId,
                                body: submittedText,
                              });
                              forgetTicketReplyRequestId(submittedKey, submitted.version);
                              clearSubmittedTicketReplyDraft(submittedKey, submitted.version);
                              if (
                                ticketScopeRef.current === ticketScopeKey &&
                                draftKeyRef.current === submittedKey
                              )
                                setError('');
                              setMessage('Reply queued. Check delivery status in the source.');
                            } catch (error) {
                              if (
                                ticketScopeRef.current === ticketScopeKey &&
                                draftKeyRef.current === submittedKey
                              )
                                setError(errorMessage(error));
                            } finally {
                              if (replyAttempts.current.get(submittedKey) === attempt) {
                                replyAttempts.current.delete(submittedKey);
                                setReplyBusyScopes((scopes) => {
                                  const next = new Set(scopes);
                                  next.delete(submittedKey);
                                  return next;
                                });
                              }
                            }
                          }}
                        >
                          Send reply
                        </button>
                      </div>
                    )}
                  {uncertainReply && (
                    <div role="alert">
                      <p>Reply outcome needs review in the source before another send.</p>
                      <p>{uncertainReply.body}</p>
                      {thread?.messages
                        .filter(
                          (entry) =>
                            entry.body === uncertainReply.body && entry.direction === 'outbound',
                        )
                        .map((entry) => (
                          <button
                            key={entry.remoteId}
                            className="secondary"
                            disabled={replyBusy || !runtimeAvailable}
                            onClick={() =>
                              void reconcileReply(
                                { requestId: uncertainReply.id, remoteId: entry.remoteId },
                                'Reply matched to the source conversation.',
                              )
                            }
                          >
                            Confirm source message {entry.remoteId}
                          </button>
                        ))}
                      <button
                        className="secondary"
                        disabled={replyBusy || !runtimeAvailable}
                        onClick={() =>
                          void reconcileReply(
                            { requestId: uncertainReply.id, confirmNotPosted: true },
                            'Marked not posted after review.',
                          )
                        }
                      >
                        Confirm no reply was posted
                      </button>
                    </div>
                  )}
                </section>
              )}
            </section>
            {session?.flow && (
              <section
                className="ticket-panel ticket-workflow-panel"
                id={`ticket-workflow-panel-${ticket.id}`}
                role="tabpanel"
                aria-labelledby={`ticket-workflow-tab-${ticket.id}`}
                hidden={activePanel !== 'workflow'}
              >
                {recovering ? (
                  <>
                    <button
                      className="ticket-text-action"
                      onClick={() => {
                        setRecovering(false);
                        requestAnimationFrame(() =>
                          document.getElementById(`ticket-workflow-tab-${ticket.id}`)?.focus(),
                        );
                      }}
                    >
                      <ArrowLeft size={14} aria-hidden="true" />
                      Back to workflow
                    </button>
                    <TicketExecution
                      state={state}
                      ticket={ticket}
                      runtimeAvailable={runtimeAvailable}
                      focusRecovery
                      onOpenWorkflowRun={onOpenWorkflowRun}
                      onOpenTicketMessages={() => {
                        setActivePanel('overview');
                        requestAnimationFrame(() => {
                          const messages = document.getElementById(`ticket-messages-${ticket.id}`);
                          messages?.focus();
                          messages?.scrollIntoView({ block: 'nearest' });
                        });
                      }}
                    />
                  </>
                ) : (
                  <>
                    {session?.flow && (
                      <TicketRunSteps
                        state={state}
                        ticket={ticket}
                        session={session}
                        working={workflowWorking || !runtimeAvailable}
                        act={actWorkflow}
                        openReview={
                          session.workspace && onOpenReview && reviewReached(session)
                            ? () => onOpenReview(session.id)
                            : undefined
                        }
                        openChat={
                          runChat && onOpenConversation && (() => onOpenConversation(runChat.id))
                        }
                        current={
                          <WorkflowRunInteraction
                            key={session.id}
                            session={session}
                            workflowLabel={(workflowId) =>
                              state.workflows.find((value) => value.id === workflowId)?.name
                            }
                            activityReservation={preparedActivityReservation}
                            working={workflowWorking || !runtimeAvailable}
                            actionError={workflowError}
                            onRecovery={() => setRecovering(true)}
                            showState={false}
                            onOpenWorkflowRun={onOpenWorkflowRun}
                            hasRunPage={hasRunPage(state, session.workflowRunId ?? session.flow.id)}
                            actions={{
                              ...ticketWorkflowActions(
                                session,
                                (action, input) => void actWorkflow(action, input),
                                {
                                  requestChanges: (feedback) =>
                                    actWorkflow('requestChanges', {
                                      instance: session.flow!.instance,
                                      feedback,
                                    }),
                                },
                              ),
                              ...workflowHumanTaskActions(session),
                              // Browser input goes straight through, so typed keys keep their order.
                              browser: async (action, input = {}) => {
                                if (!owns(session))
                                  await command('claim', {
                                    sessionId: session.id,
                                    label: 'Ticket workflow',
                                  });
                                return command(action, { sessionId: session.id, ...input });
                              },
                              requiresActivityReservation: !!approvalTargetNodeId,
                              canPrepareActivityApproval: !!session && runtimeAvailable,
                              canShowPreparedActivityApproval:
                                !!session && owns(session) && runtimeAvailable,
                              approvalControlKey:
                                session && owns(session) ? session.lease?.id : undefined,
                              approvalContextKey: JSON.stringify([
                                state.currentUser?.id,
                                state.activeContext?.id,
                                state.activeContext?.projectId,
                                state.activeContext?.principal,
                              ]),
                              prepareActivityApproval: approvalTargetNodeId
                                ? async () => {
                                    if (!session)
                                      throw new Error(
                                        'This ticket’s run isn’t available. Refresh and try again.',
                                      );
                                    if (!runtimeAvailable)
                                      throw new Error(
                                        'Reconnect to refresh before preparing approval.',
                                      );
                                    if (!owns(session))
                                      await command('claim', {
                                        sessionId: session.id,
                                        label: 'Ticket workflow',
                                      });
                                    return (
                                      await command('prepareWorkflowActivity', {
                                        workflowRunId: session.flow!.id,
                                        gateInstance: session.flow!.instance,
                                        targetNodeId: approvalTargetNodeId,
                                      })
                                    ).result;
                                  }
                                : undefined,
                              approveGate: (reservation) =>
                                void actWorkflow('approveGate', {
                                  instance: session.flow!.instance,
                                  ...(reservation
                                    ? {
                                        activityReservationId: reservation.id,
                                        activityReservationDigest: reservation.digest,
                                      }
                                    : {}),
                                }),
                            }}
                          />
                        }
                      />
                    )}
                  </>
                )}
              </section>
            )}
            {(!session?.flow || activePanel === 'overview') && (
              <TicketCommentBox
                key={ticket.id}
                state={state}
                ticket={ticket}
                runtimeAvailable={runtimeAvailable}
                onError={setMessage}
              />
            )}
          </div>
          <aside className="ticket-sidebar" aria-label="Ticket context">
            <div
              className="ticket-sidebar-actions"
              style={
                {
                  '--status-color': statusPlacement
                    ? columnColor(statusPlacement.column.color)
                    : undefined,
                } as CSSProperties
              }
            >
              <TicketStatusField
                ticket={ticket}
                placement={statusPlacement}
                choices={statusChoices}
                locked={sourceOwnsStatus || statusColumnLocked}
                runtimeAvailable={runtimeAvailable}
              />
              {!assignedAgent && !runHoldsTicket && (
                <HandToAgent state={state} ticket={ticket} runtimeAvailable={runtimeAvailable} />
              )}
            </div>
            <section className="ticket-properties-panel">
              <h2 className="sr-only">Properties</h2>
              <details className="ticket-field-group" open>
                <summary>Details</summary>
                <dl className="ticket-property-list" aria-label="Details">
                  <div>
                    <dt>Assignee</dt>
                    <dd className="ticket-assignee-field">
                      <TicketAssignee
                        state={state}
                        ticket={ticket}
                        runtimeAvailable={runtimeAvailable}
                        locked={runHoldsTicket}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt>Reviewer</dt>
                    <dd>
                      <TicketReviewerField
                        ticket={ticket}
                        members={members}
                        runtimeAvailable={runtimeAvailable}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt>Priority</dt>
                    <dd>
                      <TicketPriorityField ticket={ticket} runtimeAvailable={runtimeAvailable} />
                    </dd>
                  </div>
                  <div>
                    <dt>Label</dt>
                    <dd>
                      <TicketLabelField ticket={ticket} runtimeAvailable={runtimeAvailable} />
                    </dd>
                  </div>
                  <TicketPlanningFields
                    state={state}
                    ticket={ticket}
                    runtimeAvailable={runtimeAvailable}
                    fields={['sprint', 'dueDate']}
                  />
                </dl>
              </details>
              <details className="ticket-field-group" open>
                <summary>Development</summary>
                <dl className="ticket-property-list" aria-label="Development">
                  <div>
                    <dt>Workflow</dt>
                    <dd>
                      {session?.flow ? (
                        <button
                          type="button"
                          className="ticket-run-field"
                          onClick={() => {
                            setActivePanel('workflow');
                            requestAnimationFrame(() =>
                              document.getElementById(`ticket-workflow-tab-${ticket.id}`)?.focus(),
                            );
                          }}
                        >
                          <RunWord word={sessionRunWord(session)} />
                          <small>
                            {ticketRunDetail(
                              session,
                              sessionRunWord(session),
                              session.workflow?.name ?? ticket.workflow?.name ?? 'Workflow',
                            )}
                          </small>
                        </button>
                      ) : (
                        <span className="ticket-field-empty">Not started</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Pull request</dt>
                    <dd>
                      {pullRequest ? (
                        <button
                          type="button"
                          className="ticket-text-action ticket-pull-field"
                          onClick={() => {
                            setActivePanel('overview');
                            document
                              .querySelector('.ticket-pull-requests')
                              ?.scrollIntoView({ block: 'nearest' });
                          }}
                        >
                          #{pullRequest.number} {pullRequestWord(pullRequest)}
                          {pullRequests.length > 1 && ` +${pullRequests.length - 1}`}
                        </button>
                      ) : (
                        <span className="ticket-field-empty">None linked</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </details>
              <details
                className="ticket-field-group ticket-more-fields"
                open={moreFieldsOpen}
                onToggle={(event) => setMoreFieldsOpen(event.currentTarget.open)}
              >
                <summary>
                  More fields <small>Type, parent, reporter, dates</small>
                </summary>
                <dl className="ticket-property-list" aria-label="More fields">
                  <TicketPlanningFields
                    state={state}
                    ticket={ticket}
                    runtimeAvailable={runtimeAvailable}
                    fields={['type', 'parent', 'startDate']}
                  />
                  {ticket.reporterId && (
                    <div>
                      <dt>Reporter</dt>
                      <dd>
                        {ticket.reporterId === state.currentUser?.id
                          ? state.currentUser.displayName
                          : assigneeName({ kind: 'user', id: ticket.reporterId }, members)}
                      </dd>
                    </div>
                  )}
                  {Object.entries(ticket.customFields ?? {}).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{scalarLabel(value)}</dd>
                    </div>
                  ))}
                </dl>
                <button
                  type="button"
                  className="ticket-text-action ticket-add-field"
                  disabled={!runtimeAvailable}
                  title="Custom fields, files and agent settings"
                  onClick={() => setEditing(true)}
                >
                  <Pencil size={14} aria-hidden="true" /> Edit fields
                </button>
              </details>
            </section>
            {(created || lastChange) && (
              <p className="ticket-sidebar-footer">
                {created && (
                  <span>
                    Created {ago(created.at)} by{' '}
                    {activityActorName(created.actor, activityNames).replace(/^You$/, 'you')}
                  </span>
                )}
                {lastChange && <span>Updated {ago(lastChange.at)}</span>}
              </p>
            )}
            {(related.length > 0 || showRelatedEditor) && (
              <section className="ticket-context-related" aria-label="Related tickets">
                <div className="ticket-sidebar-heading">
                  <h3>Related tickets{related.length > 0 && <span>{related.length}</span>}</h3>
                  <button
                    type="button"
                    className="ticket-add-relation"
                    aria-label={
                      showRelatedEditor ? 'Cancel adding related ticket' : 'Add related ticket'
                    }
                    aria-expanded={showRelatedEditor}
                    aria-controls={`related-ticket-editor-${ticket.id}`}
                    disabled={linkBusy || !runtimeAvailable}
                    onClick={() => setShowRelatedEditor((value) => !value)}
                  >
                    {showRelatedEditor ? <X size={14} /> : <Plus size={14} />}
                    {showRelatedEditor ? 'Cancel' : 'Add'}
                  </button>
                </div>
                <div className="ticket-related-content">
                  {related.map(({ relation, other }) => (
                    <div className="ticket-related-row" key={relation.id}>
                      <button
                        className="ticket-record-link"
                        onClick={() => onSelectTicket(other.id)}
                      >
                        <strong>CVY-{other.id}</strong>
                        <span>{other.title}</span>
                        <small>
                          {ticketStatusPlacement(other, state.boards)?.column.name ?? other.status}
                        </small>
                      </button>
                      <details className="ticket-link-management">
                        <summary>Manage link</summary>
                        <button
                          className="secondary"
                          disabled={linkBusy || !runtimeAvailable}
                          onClick={async () => {
                            setLinkBusy(true);
                            try {
                              const source = state.tickets.find(
                                (value) => value.id === relation.sourceTicketId,
                              );
                              if (!source) throw new Error('Source ticket no longer exists.');
                              await command('unlinkTickets', {
                                relationId: relation.id,
                                sourceRevision: source.revision,
                              });
                              setError('');
                              setMessage('Ticket unlinked.');
                            } catch (error) {
                              setError(errorMessage(error));
                            } finally {
                              setLinkBusy(false);
                            }
                          }}
                        >
                          Unlink
                        </button>
                      </details>
                    </div>
                  ))}
                  {showRelatedEditor && (
                    <div
                      className="ticket-relation-editor"
                      id={`related-ticket-editor-${ticket.id}`}
                      onKeyDown={(event) => {
                        // Escape closes the editor instead of the whole ticket.
                        if (event.key !== 'Escape' || event.defaultPrevented) return;
                        event.preventDefault();
                        event.stopPropagation();
                        setShowRelatedEditor(false);
                      }}
                    >
                      <div
                        className="ticket-relation-modes"
                        role="group"
                        aria-label="Add related ticket"
                      >
                        {availableRelatedTickets.length > 0 && (
                          <button
                            type="button"
                            aria-pressed={relatedMode === 'existing'}
                            disabled={linkBusy}
                            onClick={() => setRelatedMode('existing')}
                          >
                            Link existing
                          </button>
                        )}
                        <button
                          type="button"
                          aria-pressed={relatedMode === 'new' || !availableRelatedTickets.length}
                          disabled={linkBusy}
                          onClick={() => setRelatedMode('new')}
                        >
                          Create new
                        </button>
                      </div>
                      {relatedMode === 'existing' && availableRelatedTickets.length > 0 ? (
                        <div className="ticket-relation-form">
                          <label>
                            Existing ticket
                            <Select
                              disabled={!runtimeAvailable}
                              value={relatedTicketId}
                              onChange={(event) => setRelatedTicketId(event.target.value)}
                            >
                              <option value="">Choose ticket…</option>
                              {availableRelatedTickets.map((value) => (
                                <option key={value.id} value={value.id}>
                                  #{value.id} {value.title}
                                </option>
                              ))}
                            </Select>
                          </label>
                          <button
                            className="secondary"
                            disabled={linkBusy || !runtimeAvailable || !relatedTicketId}
                            onClick={async () => {
                              setLinkBusy(true);
                              try {
                                const target = state.tickets.find(
                                  (value) => value.id === Number(relatedTicketId),
                                );
                                if (!target) throw new Error('Ticket no longer exists.');
                                await command('linkTickets', {
                                  sourceTicketId: ticket.id,
                                  sourceRevision: revision,
                                  targetTicketId: target.id,
                                  targetRevision: target.revision,
                                });
                                setRelatedTicketId('');
                                setShowRelatedEditor(false);
                                setError('');
                                setMessage('Ticket linked.');
                              } catch (error) {
                                setError(errorMessage(error));
                              } finally {
                                setLinkBusy(false);
                              }
                            }}
                          >
                            Link ticket
                          </button>
                        </div>
                      ) : (
                        <div className="ticket-relation-form">
                          <label>
                            Title
                            <input
                              value={relatedTitle}
                              disabled={!runtimeAvailable}
                              onChange={(event) => setRelatedTitle(event.target.value)}
                              placeholder={ticket.title}
                            />
                          </label>
                          {projectBoards.length > 0 && (
                            <label>
                              Board
                              <Select
                                value={relatedBoardId}
                                disabled={!runtimeAvailable}
                                onChange={(event) => setRelatedBoardId(event.target.value)}
                              >
                                <option value="">Project default</option>
                                {projectBoards.map((board) => (
                                  <option key={board.id} value={board.id}>
                                    {board.name}
                                  </option>
                                ))}
                              </Select>
                            </label>
                          )}
                          <button
                            className="secondary"
                            disabled={linkBusy || !runtimeAvailable}
                            onClick={async () => {
                              setLinkBusy(true);
                              try {
                                const result = await command('createRelatedTicket', {
                                  requestId: crypto.randomUUID(),
                                  sourceTicketId: ticket.id,
                                  sourceRevision: revision,
                                  title: relatedTitle.trim() || ticket.title,
                                  ...(relatedBoardId ? { boardId: relatedBoardId } : {}),
                                });
                                setRelatedTitle('');
                                setShowRelatedEditor(false);
                                setMessage(`Ticket #${result.result.id} created and linked.`);
                              } catch (error) {
                                setError(errorMessage(error));
                              } finally {
                                setLinkBusy(false);
                              }
                            }}
                          >
                            Create and link
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}
            {(sourceLink || hasDetails) && (
              <details
                className="ticket-context-more ticket-source-panel"
                open={syncNeedsReview || undefined}
              >
                <summary>
                  {sourceLink || ticket.externalLinks?.length ? 'Source' : 'Details'}{' '}
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                {sourceLink && (
                  <a
                    className="ticket-source-link"
                    href={sourceLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>{sourceName}</span>
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                )}
                {hasDetails && (
                  <section className="ticket-source-details" aria-label="Ticket details">
                    <dl className="ticket-facts">
                      {(ticket.externalLinks ?? []).map((link) => (
                        <div key={`${link.connectionId}:${link.remoteId}`}>
                          <dt>
                            {ticket.externalLinks?.length === 1
                              ? 'Source ID'
                              : (state.ticketConnections?.find(
                                  (source) => source.id === link.connectionId,
                                )?.name ?? link.provider)}
                          </dt>
                          <dd>{link.remoteKey}</dd>
                        </div>
                      ))}
                    </dl>
                    {ticket.externalPublish && (
                      <p role="alert">
                        We couldn’t tell whether the issue was created:{' '}
                        {ticket.externalPublish.message ?? 'The result is unknown.'}
                      </p>
                    )}
                    {ticket.externalPublish && (
                      <div className="ticket-publish-recovery">
                        <label>
                          {sourceName ?? 'Source'} issue ID, if created
                          <input
                            value={remoteIssueId}
                            onChange={(event) => setRemoteIssueId(event.target.value)}
                          />
                        </label>
                        <button
                          className="secondary"
                          disabled={publishing || !runtimeAvailable || !remoteIssueId.trim()}
                          onClick={async () => {
                            setPublishing(true);
                            try {
                              await command('reconcileTicketPublish', {
                                ticketId: ticket.id,
                                revision: ticket.revision,
                                remoteId: remoteIssueId.trim(),
                              });
                              setError('');
                              setMessage('Source issue linked.');
                            } catch (error) {
                              setError(errorMessage(error));
                            } finally {
                              setPublishing(false);
                            }
                          }}
                        >
                          Link issue
                        </button>
                        <button
                          className="secondary"
                          disabled={publishing || !runtimeAvailable}
                          onClick={async () => {
                            if (
                              !(await confirmAction(
                                'Confirm you checked the source and no issue was created?',
                                { confirmLabel: 'No issue was created', danger: false },
                              ))
                            )
                              return;
                            setPublishing(true);
                            try {
                              await command('reconcileTicketPublish', {
                                ticketId: ticket.id,
                                revision: ticket.revision,
                                confirmNotCreated: true,
                              });
                              setError('');
                              setMessage('Marked as not created. You can publish again.');
                            } catch (error) {
                              setError(errorMessage(error));
                            } finally {
                              setPublishing(false);
                            }
                          }}
                        >
                          No issue was created
                        </button>
                      </div>
                    )}
                    {ticket.externalLinks
                      ?.filter((link) => link.syncState === 'error')
                      .map((link) => {
                        const connection = state.ticketConnections?.find(
                          (item) => item.id === link.connectionId,
                        );
                        const sourceName = connection?.name ?? 'external source';
                        return (
                          <div key={link.connectionId} className="ticket-sync-issue" role="alert">
                            <p>{link.message ?? 'Sync needs review.'}</p>
                            <details>
                              <summary>Compare content</summary>
                              <dl>
                                <dt>Title in Convoy</dt>
                                <dd>{ticket.title}</dd>
                                <dt>Last observed title in {sourceName}</dt>
                                <dd>{link.remoteTitle ?? 'Unknown'}</dd>
                                <dt>Description in Convoy</dt>
                                <dd>{ticket.description || 'Empty'}</dd>
                                <dt>Last observed description in {sourceName}</dt>
                                <dd>{link.remoteDescription || 'Empty'}</dd>
                                {link.remoteStatus !== undefined && (
                                  <>
                                    <dt>Status in Convoy</dt>
                                    <dd>{ticket.status}</dd>
                                    <dt>Last observed status in {sourceName}</dt>
                                    <dd>{link.remoteStatus}</dd>
                                  </>
                                )}
                                {link.remotePriority !== undefined && (
                                  <>
                                    <dt>Priority in Convoy</dt>
                                    <dd>{ticket.priority}</dd>
                                    <dt>Last observed priority in {sourceName}</dt>
                                    <dd>{link.remotePriority}</dd>
                                  </>
                                )}
                              </dl>
                            </details>
                            {connection?.capabilities?.update && (
                              <button
                                className="secondary"
                                disabled={publishing || !runtimeAvailable}
                                onClick={async () => {
                                  setPublishing(true);
                                  try {
                                    const result = await command('syncExternalTicket', {
                                      ticketId: ticket.id,
                                      revision: ticket.revision,
                                      connectionId: link.connectionId,
                                      resolution: 'local',
                                    });
                                    setMessage(
                                      result.result.externalLinks?.[0]?.syncState === 'linked'
                                        ? `${sourceName} updated.`
                                        : 'Sync still needs review.',
                                    );
                                  } catch (error) {
                                    setError(errorMessage(error));
                                  } finally {
                                    setPublishing(false);
                                  }
                                }}
                              >
                                Use Convoy values
                              </button>
                            )}
                            <button
                              className="secondary"
                              disabled={publishing || !runtimeAvailable}
                              onClick={async () => {
                                setPublishing(true);
                                try {
                                  await command('syncExternalTicket', {
                                    ticketId: ticket.id,
                                    revision: ticket.revision,
                                    connectionId: link.connectionId,
                                    resolution: 'remote',
                                  });
                                  setMessage(`${sourceName} values applied.`);
                                } catch (error) {
                                  setError(errorMessage(error));
                                } finally {
                                  setPublishing(false);
                                }
                              }}
                            >
                              Use {sourceName} values
                            </button>
                          </div>
                        );
                      })}
                    {!ticket.externalLinks?.length &&
                      !ticket.externalPublish &&
                      availableConnections.length > 0 && (
                        <label>
                          Publish to
                          <Select
                            defaultValue=""
                            disabled={publishing || !runtimeAvailable}
                            onChange={async (event) => {
                              if (!event.target.value) return;
                              setPublishing(true);
                              try {
                                const result = await command('publishTicket', {
                                  requestId: crypto.randomUUID(),
                                  ticketId: ticket.id,
                                  revision: ticket.revision,
                                  connectionId: event.target.value,
                                });
                                setMessage(
                                  result.result.externalPublish
                                    ? 'External creation needs review.'
                                    : 'Ticket published.',
                                );
                              } catch (error) {
                                setError(errorMessage(error));
                              } finally {
                                setPublishing(false);
                              }
                            }}
                          >
                            <option value="">Choose destination…</option>
                            {availableConnections.map((connection) => (
                              <option key={connection.id} value={connection.id}>
                                {connection.name}
                              </option>
                            ))}
                          </Select>
                        </label>
                      )}
                  </section>
                )}
              </details>
            )}
          </aside>
        </div>
      </section>
    );
  return (
    <form
      ref={editForm}
      className="runtime-form ticket-edit-form"
      onKeyDown={(event) => {
        // Escape cancels the edit instead of closing the whole ticket.
        if (event.key !== 'Escape' || event.defaultPrevented || saving) return;
        event.preventDefault();
        event.stopPropagation();
        setEditing(false);
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving || !runtimeAvailable) return;
        setSaving(true);
        setMessage('');
        setError('');
        try {
          const response = await command('updateTicket', {
            taskId: ticket.id,
            revision,
            patch: { customFields },
          });
          setRevision(response.result.revision);
          setEditing(false);
        } catch (reason) {
          setError(errorMessage(reason));
        } finally {
          setSaving(false);
        }
      }}
    >
      <h1 id={`ticket-title-${ticket.id}`} className="ticket-edit-heading">
        {ticket.title}
      </h1>
      <fieldset className="ticket-edit-disabled" disabled={!runtimeAvailable || saving}>
        <legend className="sr-only">Ticket fields</legend>
        <TicketFiles
          ticket={ticket}
          editing
          runtimeAvailable={runtimeAvailable}
          revisionChanged={setRevision}
        />
        <details className="ticket-properties" open>
          <summary>Properties</summary>
          <details className="ticket-extra-fields">
            <summary>Custom fields</summary>
            <fieldset className="ticket-custom-fields">
              <legend className="sr-only">Custom fields</legend>
              {Object.entries(customFields).map(([key, value]) => (
                <div className="ticket-custom-field" key={key}>
                  <input aria-label={`Custom field ${key} name`} value={key} readOnly />
                  <input
                    aria-label={`Custom field ${key} value`}
                    value={String(value ?? '')}
                    onChange={(event) => patchField(key, event.target.value)}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove custom field ${key}`}
                    onClick={() => removeField(key)}
                  >
                    ×
                  </button>
                </div>
              ))}
              <div className="ticket-custom-field-add">
                <input
                  aria-label="New custom field name"
                  placeholder="Field name"
                  value={newFieldName}
                  onChange={(event) => {
                    setNewFieldName(event.target.value);
                    setFieldError('');
                  }}
                />
                <input
                  aria-label="New custom field value"
                  placeholder="Value"
                  value={newFieldValue}
                  onChange={(event) => setNewFieldValue(event.target.value)}
                />
                <button type="button" className="secondary" onClick={addField}>
                  Add
                </button>
              </div>
              {fieldError && <p role="alert">{fieldError}</p>}
            </fieldset>
          </details>
          <details className="disclosure runtime-details">
            <summary>Where agents run</summary>
            <PlacementEditor state={state} target={ticket} ticket />
          </details>
        </details>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="ticket-edit-actions">
        <button type="button" className="secondary" onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button
          className="primary ticket-save"
          disabled={saving || !runtimeAvailable}
          title={!runtimeAvailable ? 'Reconnect to refresh before saving.' : undefined}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
