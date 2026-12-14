import type { ContextFile } from './files';
import type { ExecutionProfileId } from './execution';

export type Placement = {
  mode: 'inherit' | 'none' | 'pinned' | 'pool';
  runnerId?: string;
  poolId?: string;
  requiredTools?: string[];
  requiredTags?: string[];
  preferEnvironmentIds?: string[];
  strategy?: string;
};

export type Project = {
  runtime?: import('./execution').RuntimeSelection;
  id: string;
  organizationId: string;
  teamId?: string;
  name: string;
  description: string;
  revision: number;
  placement: Placement;
  executionProfile: ExecutionProfileId;
  /** The most an agent in this project can get. Absent means the default limit. */
  agentAccessLimit?: import('./execution').AgentAccess;
  /** Sites agents can reach when Internet is set to approved sites. */
  approvedSites?: string[];
  /** Lasting facts the project's agents remember across chats. */
  memory?: ProjectMemoryItem[];
  /** The database the Data view opens. */
  database?: import('./data').ProjectDatabase;
  /** Queries saved in the Data view, shared with the project. */
  queries?: import('./data').SavedDataQuery[];
  /** The kinds of work the project's tickets can be (Epic, Story, Bug...). */
  workTypes?: WorkType[];
  /** Files every agent run in the project gets, such as a CV to upload. */
  files?: import('./files').ContextFile[];
};
export type ProjectMemoryItem = { id: string; text: string; at: string; source?: string };
/** A kind of work, as in Jira. Top-level types never sit under another ticket. */
export type WorkType = {
  id: string;
  name: string;
  icon: string;
  color: string;
  topLevel?: boolean;
};
export type TicketScalar = string | number | boolean | null;
export type ExternalTicketLink = {
  connectionId: string;
  provider: string;
  remoteId: string;
  remoteKey: string;
  url: string;
  /** The ticket stands for a remote container (a Linear project, a ClickUp list), not an issue. */
  container?: true;
  syncState: 'linked' | 'error' | 'outcome-unknown';
  message?: string;
  remoteTitle?: string;
  remoteDescription?: string;
  remoteStatus?: string;
  mappedStatus?: string;
  remotePriority?: string;
  mappedPriority?: 'Low' | 'Medium' | 'High';
  remoteVersion?: string;
  /** Technical evidence from the source's detail read, for agents working the ticket. */
  diagnostics?: Record<string, unknown>;
  /** The remote version the diagnostics were read at. */
  diagnosticsVersion?: string;
  fieldOwnership?: {
    title: 'convoy' | 'external';
    description: 'convoy' | 'external';
    status?: 'convoy' | 'external';
    priority?: 'convoy' | 'external';
  };
};
export type TicketSourceManifest = {
  apiVersion: 'convoy.dev/v1alpha1';
  kind: 'TicketSource';
  metadata?: { name: string };
  connection: {
    baseUrl: string;
    authentication:
      | { type: 'bearer'; credential: string }
      | { type: 'header'; credential: string; header: string };
    writeAuthentication?:
      | { type: 'bearer'; credential: string }
      | { type: 'header'; credential: string; header: string };
  };
  operations: {
    list: {
      method: 'GET';
      path: string;
      query?: Record<string, string>;
      response: { items: string; nextCursor?: string; total?: string };
    };
    get?: {
      method: 'GET';
      path: string;
      query?: Record<string, string>;
      response: { item: string };
    };
    thread?: {
      method: 'GET';
      path: string;
      response: { items: string };
    };
    reply?: {
      method: 'POST';
      path: string;
      response: { commentId: string; deliveryStatus?: string };
    };
  };
  threadMapping?: {
    id: string;
    body: string;
    authorRole: string;
    createdAt: string;
    deliveryStatus?: string;
    direction?: string;
    directionByAuthorRole?: Record<string, 'inbound' | 'outbound'>;
  };
  mapping: {
    remoteId: string;
    remoteKey: string;
    title: string;
    description?: string;
    status?: string;
    priority?: string;
    remoteVersion: string;
    updatedAt?: string;
    url?: string;
    urlTemplate?: string;
    /** Selects an object from the get operation's item; needs a get operation. */
    diagnostics?: string;
  };
  values?: {
    status?: Record<string, string>;
    priority?: Record<string, string>;
  };
  ownership?: {
    title?: 'convoy' | 'external';
    description?: 'convoy' | 'external';
    status?: 'convoy' | 'external';
    priority?: 'convoy' | 'external';
  };
};
type TicketConnectionBase = {
  id: string;
  organizationId: string;
  name: string;
  enabled: boolean;
  capabilities?: {
    import: true;
    create: boolean;
    update: boolean;
    threadRead?: boolean;
    reply?: boolean;
    statusWrite?: boolean;
  };
  /** Linear, ClickUp and GitHub Issues: what each source status means on the board, filled by name and kind on first sync. */
  statusMap?: Record<string, string>;
  /** Linear, ClickUp and GitHub Issues: the source status a move to each board status sets. */
  statusTargets?: Record<string, string>;
  /** 'source' when Convoy only follows the source's status and its cards can't be moved here. */
  statusMode?: 'source';
  /** Linear and ClickUp: the source's own kinds of work (task types, labels), read on sync. */
  sourceTypes?: { id: string; name: string }[];
  /** Which work type each source type becomes; '' or missing uses the import's default. */
  typeMap?: Record<string, string>;
  /** Which top-level work type each container kind (Linear project, ClickUp list) becomes; '' for none. */
  levelMap?: Record<string, string>;
  revision: number;
};
/** The remote container a connection points at, chosen in the picker. */
export type SourceScope = {
  kind: 'team' | 'project' | 'space' | 'folder' | 'list';
  id: string;
  name: string;
};
/** One container the picker lists. */
export type SourceContainer = SourceScope & {
  kind: SourceScope['kind'] | 'workspace';
  selectable: boolean;
  hasChildren: boolean;
  teamId?: string;
  workspaceId?: string;
};
export type TicketConnection = TicketConnectionBase &
  (
    | {
        provider: 'linear';
        teamId: string;
        credentialEnv: string;
        /** A Team, or one Project in it. None reads the whole team. */
        scope?: SourceScope;
        manifest?: never;
      }
    | {
        provider: 'clickup';
        /** Where new tasks go; also what is read when there is no scope. */
        listId: string;
        credentialEnv: string;
        /** A Space, Folder or List; Spaces and Folders are read through their Workspace. */
        scope?: SourceScope;
        workspaceId?: string;
        manifest?: never;
        teamId?: never;
      }
    | {
        provider: 'github-issues';
        /** owner/name */
        repository: string;
        /** A Projects board of the repository's owner whose Status options the columns match. */
        projectNumber?: number;
        credentialEnv: string;
        manifest?: never;
        teamId?: never;
      }
    | {
        provider: 'custom-http';
        manifest: TicketSourceManifest;
        teamId?: never;
        credentialEnv?: never;
      }
  );
/** A GitHub token connection that links pull requests to tickets. */
export type GithubConnection = {
  id: string;
  organizationId: string;
  name: string;
  repositories: string[];
  credentialEnv: string;
  enabled: boolean;
  revision: number;
  /** The GitHub account the token acts as, learned on sync; reviews post as it. */
  login?: string;
  lastSyncedAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
};
/** The last synced state of a GitHub pull request linked to a ticket. GitHub stays the record. */
export type PullRequestLink = {
  id: string;
  connectionId: string;
  ticketId: number;
  linkedBy: 'id' | 'hand';
  repository: string;
  number: number;
  url: string;
  title: string;
  /** The pull request's description, cut to 4,000 characters. */
  description: string;
  author: { login: string };
  branch: string;
  base: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  headSha: string;
  requestedReviewers: string[];
  checks: {
    id?: number;
    name: string;
    state: 'passed' | 'failed' | 'pending' | 'skipped';
    url?: string;
  }[];
  reviews: { login: string; state: 'approved' | 'changes_requested' | 'commented'; sha: string }[];
  updatedAt: string;
  syncedAt: string;
  /** "Fix CI and merge": an agent fixes failed checks, and Convoy merges once they all pass. */
  autoMerge?: AutoMerge;
};
export type AutoMerge = {
  status: 'watching' | 'fixing' | 'merged' | 'stopped';
  since: string;
  /** The model that fixes failed checks. */
  model: string;
  /** Each fix: the head whose checks failed, which checks, and the chat that fixed them. */
  attempts: { sha: string; checks: string[]; sessionId: string; at: string }[];
  /** The chat fixing the checks now. */
  sessionId?: string;
  /** Why Convoy stopped or is waiting, in words. */
  message?: string;
};
export type ProductionErrorSettings = {
  provider: 'sentry';
  host: string;
  organization: string;
  projects: string[];
  credentialEnv: string;
};
export type ProductionAlertSettings = {
  provider: 'alertmanager';
  url: string;
  credentialEnv?: string;
  /** Label matchers that pick the project's alerts, such as namespace=~"erp.*". */
  matchers: string[];
};
/** A firing alert as the Alerts list shows it. */
export type ProductionAlert = {
  id: string;
  /** The alerting tool's name, such as Alertmanager. */
  source: string;
  name: string;
  severity: string;
  summary: string;
  description: string;
  labels: { key: string; value: string }[];
  startsAt: string;
  url: string;
  ticketId?: number;
};
export type ProductionDeploySettings =
  | { provider: 'github'; githubConnectionId: string; repository: string }
  | {
      provider: 'argocd';
      server: string;
      credentialEnv: string;
      /** Each Argo CD application and the environment it deploys, such as Production. */
      applications: { name: string; environment: string }[];
    };
/** A deploy as the Deploys list shows it. */
export type ProductionDeploy = {
  id: string;
  /** The deploy tool's name, such as Argo CD. */
  source: string;
  environment: string;
  state: 'ready' | 'building' | 'failed' | 'inactive';
  sha: string;
  ref: string;
  message: string;
  author: string;
  url: string;
  environmentUrl: string;
  createdAt: string;
  /** The newest ready deploy of its environment. */
  current: boolean;
  ticketId?: number;
};
/** Where a project's production feedback comes from. The token stays in the server environment. */
export type ProductionSource = {
  id: string;
  organizationId: string;
  projectId: string;
  /** The project's error tracker. Each provider keeps its own settings; tokens stay on the server. */
  errors?: ProductionErrorSettings;
  /** Where firing alerts are read from. */
  alerts?: ProductionAlertSettings;
  /** Where deploys are read from. */
  deploys?: ProductionDeploySettings;
  revision: number;
};
/** A ticket made from a Sentry issue. Sentry stays the record for the error itself. */
export type ProductionErrorLink = {
  id: string;
  projectId: string;
  /** The error's ID, or `alert:<fingerprint>` for an alert. */
  issueId: string;
  kind?: 'error' | 'alert';
  shortId: string;
  title: string;
  culprit: string;
  url: string;
  ticketId: number;
  createdAt: string;
};
/** An unresolved Sentry issue as the Errors list shows it. */
export type ProductionError = {
  id: string;
  /** The error tracker's name, such as Sentry, for "Open in Sentry". */
  source: string;
  shortId: string;
  title: string;
  culprit: string;
  url: string;
  status: string;
  level: string;
  project: string;
  events: number;
  users: number;
  firstSeen: string;
  lastSeen: string;
  /** Event counts for the last 24 hours, oldest first. */
  trend: number[];
  firstRelease?: string;
  ticketId?: number;
};
export type ProductionStackFrame = {
  file: string;
  function: string;
  line?: number;
  inApp: boolean;
  context: { line: number; code: string }[];
};
/** An error with its latest event: the stack trace first, then logs and tags. */
export type ProductionErrorDetail = ProductionError & {
  event: {
    id: string;
    release?: string;
    environment?: string;
    exceptions: { type: string; value: string; frames: ProductionStackFrame[] }[];
    breadcrumbs: { timestamp: string; category: string; level: string; message: string }[];
    tags: { key: string; value: string }[];
  };
};
export type TicketImportBinding = {
  id: string;
  connectionId: string;
  projectId: string;
  name: string;
  workType: string;
  enabled: boolean;
  revision: number;
  pollIntervalMinutes?: number;
  lastAttemptAt?: string;
  cursor?: string;
  runId?: string;
  lastSyncedAt?: string;
  lastError?: string;
};
export type TicketImportMembership = {
  id: string;
  bindingId: string;
  ticketId: number;
  seenRunId: string;
};
export type TicketThread = {
  id: string;
  ticketId: number;
  connectionId: string;
  messages: Array<{
    remoteId: string;
    body: string;
    authorRole: string;
    direction: 'inbound' | 'outbound' | 'unknown';
    createdAt: string;
    deliveryStatus?: string;
  }>;
  revision: number;
  syncedAt: string;
};
/** One immutable entry in a ticket's activity; a deleted comment keeps its place. */
/** A value agents in a project get as an environment variable. Its value never leaves the daemon. */
export type ProjectSecret = {
  id: string;
  projectId: string;
  name: string;
  /** The environments it is limited to; empty means every environment. */
  environmentIds: string[];
  revision: number;
  updatedAt: string;
  updatedBy: TicketActivityEntry['actor'];
};
/** Someone named a person in a ticket comment; it waits in their Inbox until they mark it done. */
export type Mention = {
  id: string;
  userId: string;
  ticketId: number;
  /** The comment's activity entry. */
  entryId: string;
  by: TicketActivityEntry['actor'];
  at: string;
  /** The comment as plain text, cut to 280 characters. */
  excerpt: string;
  doneAt?: string;
};
export type TicketActivityEntry = {
  id: string;
  ticketId: number;
  sequence: number;
  at: string;
  actor: { kind: 'user' | 'service' | 'agent'; id: string } | { kind: 'system' };
} & (
  | { kind: 'created'; data: { origin: string } }
  | {
      kind: 'comment';
      data: { body: string; editedAt?: string } | { deleted: true; deletedAt: string };
    }
  | { kind: 'fieldChanged'; data: { field: string; from?: string; to?: string } }
  | { kind: 'moved'; data: { boardId: string; from: string | null; to: string | null } }
  | {
      kind: 'relationChanged';
      data: { ticketId: number; kind: string; change: 'linked' | 'unlinked' };
    }
  | {
      kind: 'run';
      data: {
        runId: string;
        workflow: string;
        state: 'started' | 'running' | 'waiting' | 'finished' | 'failed' | 'cancelled';
      };
    }
);
export type TicketReply = {
  id: string;
  ticketId: number;
  connectionId: string;
  body: string;
  status: 'pending' | 'outcome-unknown' | 'queued' | 'not-posted';
  createdAt?: string;
  remoteId?: string;
  deliveryStatus?: string;
  message?: string;
};
export type TicketStatusChange = {
  id: string;
  ticketId: number;
  connectionId: string;
  status: string;
  evidenceReplyRequestId?: string;
  remoteVersion: string;
  state: 'pending' | 'outcome-unknown' | 'rejected' | 'applied';
  resultRemoteVersion?: string;
  message?: string;
  createdAt: string;
};
/** A person or an agent, or nobody. */
export type TicketAssignee = { kind: 'user'; id: string } | { kind: 'agent'; name: string } | null;
export type Ticket = {
  id: number;
  executionSessionId?: string;
  projectId: string;
  workType?: string;
  title: string;
  description: string;
  status: string;
  label: string;
  /** Compatibility: the assigned agent's name, otherwise 'Unassigned'. */
  agent: string;
  assignee?: TicketAssignee;
  reviewerId?: string;
  reporterId?: string;
  priority: string;
  customFields?: Record<string, TicketScalar>;
  origin?: 'convoy' | 'external' | 'browser-import' | 'session-migration';
  externalLinks?: ExternalTicketLink[];
  externalPublish?: {
    connectionId: string;
    requestId: string;
    state: 'pending' | 'outcome-unknown';
    message?: string;
  };
  attachments?: ContextFile[];
  revision: number;
  placement: Placement;
  executionProfile: ExecutionProfileId | 'inherit';
  runnerId?: string;
  workflow?: { id: string; name: string; version: number } | null;
  executionStatus?: string;
  /** The sprint this ticket is planned in; absent means the backlog. */
  sprintId?: string;
  /** The epic this ticket belongs to. */
  parentId?: number;
  /** Roadmap dates, as YYYY-MM-DD. */
  startDate?: string;
  dueDate?: string;
};
/** A Jira-style sprint: planned, then active (at most one per project), then closed. */
export type Sprint = {
  id: string;
  projectId: string;
  name: string;
  goal: string;
  startDate: string | null;
  endDate: string | null;
  state: 'planned' | 'active' | 'closed';
  completedAt?: string;
};
/** Direction records provenance; kind is an opaque project/workflow-defined value. */
export type TicketRelation = {
  id: string;
  sourceTicketId: number;
  targetTicketId: number;
  kind: string;
  createdAt: string;
};
export type Conversation = {
  id: string;
  sessionId: string;
  title: string;
  projectId?: string | null;
  linkedTicketIds: number[];
  activeTicketId?: number | null;
  updatedAt?: string;
  /** Set on a chat a scheduled task started; those chats are listed under their task. */
  scheduledTaskId?: string;
  /** Pinned chats sit at the top of the list. */
  pinned?: boolean;
  /** Archived chats are hidden from the list until shown. */
  archived?: boolean;
  /** Set on a helper's chat: the chat session that started it. */
  helperOf?: string;
};

export type ScheduleRepeat = 'hourly' | 'daily' | 'weekdays' | 'weekly';
export type TaskSchedule = {
  repeat: ScheduleRepeat;
  /** Wall-clock HH:MM in timeZone; hourly uses only the minutes. */
  time: string;
  timeZone: string;
  /** Weekly only: 0 is Sunday. */
  day?: number;
};
export type ScheduledTaskRun = {
  id: string;
  at: string;
  trigger: 'schedule' | 'manual';
  conversationId?: string;
  sessionId?: string;
  error?: string;
  /** First line of the agent's last reply. */
  summary?: string;
};
export type ScheduledTask = {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  model: string;
  schedule: TaskSchedule;
  enabled: boolean;
  nextRunAt: string | null;
  createdAt: string;
  revision: number;
  /** Newest first. */
  runs: ScheduledTaskRun[];
};

export type BoardColumn = {
  id: string;
  name: string;
  color: string;
  /** The ticket status this column holds; every board groups by status. A new column without one uses its name. */
  value?: string;
  wipLimit?: number | null;
};

export type BoardPlacement = {
  ticketId: number;
  columnId: string;
};

export type BoardFilters = {
  projectIds?: string[];
  origins?: NonNullable<Ticket['origin']>[];
  workTypes?: string[];
  importBindingIds?: string[];
  statuses?: string[];
  labels?: string[];
  agents?: string[];
  priorities?: string[];
  query?: string;
};

export type BoardSwimlanes = {
  mode: 'none' | 'project' | 'agent' | 'priority' | 'field';
  field?: string;
  values?: string[];
};

export type Board = {
  id: string;
  name: string;
  description: string;
  projectIds: string[];
  columns: BoardColumn[];
  swimlanes: BoardSwimlanes;
  filters: BoardFilters;
  cardFields: string[];
  creationPolicy?: { mode: 'convoy' | 'ask' | 'connection'; connectionId?: string };
  creationWorkType?: string;
  destinationConnectionIds?: string[];
  density: 'compact' | 'comfortable' | 'spacious';
  revision: number;
  tickets: BoardPlacement[];
};

export type BoardTemplate = Omit<Board, 'projectIds' | 'tickets'>;

/** One person on one ticket or wiki page right now. Never persisted. */
export type Presence = {
  userId: string;
  displayName: string;
  projectId: string;
  ticketId?: number;
  pageId?: string;
  editing?: 'description' | 'page';
  /** When they arrived (ms since epoch). */
  since: number;
};
