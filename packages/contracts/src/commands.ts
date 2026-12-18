import type {
  CapabilityProfile,
  CodePlugin,
  InstalledPlugin,
  PluginPlace,
  PluginWidget,
  PluginCatalog,
  PluginContents,
  PluginSource,
  ProfileRef,
  SkillRevision,
  SkillCatalogue,
  SkillRoot,
  SkillSource,
  SkillSourceInstance,
  SkillFile,
  SkillSelection,
  SkillSnapshot,
  SkillScope,
} from './model/capabilities';
import type {
  Environment,
  EnvironmentAccessBinding,
  ExecutionProfileId,
  Runner,
  RunnerPool,
} from './model/execution';
import type {
  ContextRef,
  Membership,
  MembershipScope,
  OrganizationInvitation,
  PolicyEffect,
  PrincipalRef,
  ServicePrincipal,
  Team,
  WorkloadIdentity,
} from './model/access';
import type { AiAppAccess } from './snapshots';
import type { SecurityAuditQuery } from './model/audit';
import type {
  DataFilter,
  DataPage,
  DataQueryResult,
  DataSort,
  DataStructure,
  DataTableRef,
  DataTableSummary,
  FoundDatabase,
  ProjectDatabase,
  SavedDataQuery,
} from './model/data';
import type {
  ModelRouteCandidate,
  ProviderConnectionOwner,
  SecretReference,
} from './model/providers';
import type { ChatMention, ContextFile } from './model/session';
import type {
  Board,
  BoardPlacement,
  BoardTemplate,
  Conversation,
  Placement,
  Project,
  Ticket,
  TicketConnection,
  GithubConnection,
  PullRequestLink,
  ProductionSource,
  ProductionErrorSettings,
  ProductionDeploySettings,
  ProductionAlertSettings,
  ProductionAlert,
  ProductionDeploy,
  ProductionError,
  ProductionErrorDetail,
} from './model/work';
import type {
  WorkflowDefinition,
  AutomationRule,
  WorkflowCompositionLimits,
  WorkflowJsonSchema,
} from './model/workflows';

type ProjectDataset = {
  id: string;
  projectId: string;
  dataset: string;
  schema: WorkflowJsonSchema;
  createdAt: string;
};

type DatasetRecord = {
  key: string;
  value: Record<string, unknown>;
  revision: number;
  nextCheckAt: string | null;
  updatedAt: string;
  writer: { principal: unknown; workflowRunId?: string };
};

type SessionTarget = { sessionId?: string; taskId?: string | number };
type RequestIdentity = { requestId: string };
type Revision = { revision: number };
type ProfileReference = ProfileRef;
type BoardDefinition = Pick<Board, 'name' | 'columns'> &
  Partial<
    Pick<
      Board,
      | 'id'
      | 'description'
      | 'revision'
      | 'projectIds'
      | 'swimlanes'
      | 'filters'
      | 'cardFields'
      | 'creationPolicy'
      | 'destinationConnectionIds'
      | 'density'
    >
  >;
type BoardTemplateDefinition = Pick<BoardTemplate, 'name' | 'columns'> &
  Partial<
    Pick<
      BoardTemplate,
      | 'id'
      | 'description'
      | 'revision'
      | 'swimlanes'
      | 'filters'
      | 'cardFields'
      | 'creationPolicy'
      | 'destinationConnectionIds'
      | 'density'
    >
  >;

/** How a workspace's branch stands against its remote; no upstream means it isn't published. */
/** Whether Code runs as you in a folder: see `openCode`. */
export type CodeTrust = 'trusted' | 'ask' | 'contained';
export type BranchSync = { upstream: string | null; ahead: number; behind: number };

export type RuntimeCommandInputMap = {
  updateKnowledgeCollection: {
    collectionId: string;
    expectedRevision: number;
    name: string;
    description: string;
    startPageIds: string[];
    pageOrder: string[];
  };
  createProjectDataset: { projectId: string; dataset: string; schema: WorkflowJsonSchema };
  listProjectDatasets: { projectId: string };
  getDatasetRecord: { projectId: string; dataset: string; key: string };
  listDatasetRecords: {
    projectId: string;
    dataset: string;
    afterKey?: string;
    dueBefore?: string;
    limit?: number;
  };
  putDatasetRecord: {
    projectId: string;
    dataset: string;
    key: string;
    value: Record<string, unknown>;
    expectedRevision: number;
    nextCheckAt?: string;
    requestId?: string;
  };
  createKnowledgeCollection: { projectId: string; name: string };
  setKnowledgeCollectionState: {
    collectionId: string;
    expectedRevision: number;
    state: 'active' | 'archived';
  };
  saveKnowledgeDraft: {
    /** Without a collection, a new page goes to its parent's collection or the project's first one. */
    projectId?: string;
    collectionId?: string;
    /** New pages only; use moveKnowledgePage afterwards. */
    parentId?: string;
    pageId?: string;
    expectedRevision: number;
    title: string;
    body: string;
    aliases?: string[];
    language?: string;
    applicability?: string;
  };
  publishKnowledgePage: { pageId: string; expectedRevision: number };
  setKnowledgePageState: { pageId: string; expectedRevision: number; state: 'active' | 'archived' };
  /** `parentId: null` moves the page to the top of its (or the given) collection. */
  moveKnowledgePage: {
    pageId: string;
    expectedRevision: number;
    parentId?: string | null;
    collectionId?: string;
  };
  listKnowledgePages: {
    projectId: string;
    collectionId?: string;
    offset?: number;
    limit?: number;
    draft?: boolean;
  };
  readKnowledgePage: {
    pageId: string;
    /** Refuses a page from another project. */
    projectId?: string;
    version?: number;
    draft?: boolean;
    offset?: number;
    limit?: number;
    anchor?: string;
  };
  searchKnowledge: { projectId: string; query: string; collectionId?: string; limit?: number };
  publishRuntimeDefinition: {
    projectId: string;
    organizationId?: string;
    definition: import('./model/execution').RuntimeDefinitionInput;
    baseVersion: number;
  };
  querySecurityAudit: SecurityAuditQuery;
  exportSecurityAudit: SecurityAuditQuery & { format?: 'jsonl' };
  advance: SessionTarget;
  refreshWorkspaceGuidance: SessionTarget & { captureId: string | null };
  answerQuestion: SessionTarget & {
    questionId: string;
    outcome?: string;
    values?: Record<string, unknown>;
  };
  approveGate: SessionTarget & {
    instance: string;
    activityReservationId?: string;
    activityReservationDigest?: string;
  };
  attachContext: SessionTarget & ({ path: string } | { name: string; mime: string; data: string });
  attachProjectFile: {
    projectId: string;
    revision: number;
    name: string;
    mime: string;
    data: string;
  };
  removeProjectFile: { projectId: string; revision: number; attachmentId: string };
  attachTicketFile: {
    taskId: number;
    revision: number;
    name: string;
    mime: string;
    data: string;
  };
  cancelWorkflow: SessionTarget;
  claim: SessionTarget & { label?: string };
  selectActiveContext: { context: ContextRef };
  createOrganization: {
    slug: string;
    displayName: string;
    kind: 'personal' | 'team' | 'enterprise';
  };
  createTeam: { organizationId: string; slug: string; displayName: string };
  createMembership: {
    organizationId: string;
    principal: PrincipalRef;
    scope: MembershipScope;
    roles: string[];
  };
  updateMembership: {
    organizationId: string;
    membershipId: string;
    roles?: string[];
    state?: 'active' | 'suspended' | 'revoked';
  };
  saveOrganizationPolicy: {
    organizationId: string;
    scope: MembershipScope;
    rules: {
      permissions?: Record<string, PolicyEffect>;
      personalProviders?: PolicyEffect;
      fullSystemAccess?: PolicyEffect;
    };
    baseRevision: number;
  };
  createInvitation: {
    organizationId: string;
    scope: MembershipScope;
    roles: string[];
    email?: string;
    domain?: string;
    ttlMs: number;
  };
  acceptInvitation: { token: string };
  beginOrganizationDomainVerification: {
    organizationId: string;
    domain: string;
    ttlMs?: number;
  };
  completeOrganizationDomainVerification: {
    organizationId: string;
    domainVerificationId: string;
  };
  configureEnterpriseIdentityProvider: {
    organizationId: string;
    protocol: 'oidc' | 'saml';
    issuer: string;
    displayName: string;
    verifiedDomains: string[];
    jit: { enabled: boolean; defaultRoles: string[] };
    scimEnabled: boolean;
    requiredAuthenticationStrength?: string;
    requireMfa?: boolean;
  };
  saveIdentityProviderGroupMapping: {
    organizationId: string;
    identityProviderId: string;
    externalGroupId: string;
    scope: MembershipScope;
    roles: string[];
  };
  provisionExternalIdentity: {
    organizationId: string;
    identityProviderId: string;
    request: Record<string, unknown>;
  };
  deprovisionExternalIdentity: {
    organizationId: string;
    identityProviderId: string;
    request: Record<string, unknown>;
  };
  createWorkloadIdentity: { organizationId: string; displayName: string };
  revokeWorkloadIdentity: {
    organizationId: string;
    workloadIdentityId: string;
    expectedRevision: number;
  };
  createServicePrincipal: { organizationId: string; displayName: string; ttlMs?: number };
  rotateServicePrincipalCredential: {
    organizationId: string;
    servicePrincipalId: string;
    expectedRevision: number;
    ttlMs?: number;
  };
  revokeServicePrincipal: {
    organizationId: string;
    servicePrincipalId: string;
    expectedRevision: number;
  };
  createProviderConnection: {
    organizationId: string;
    providerId: string;
    displayName: string;
    owner: ProviderConnectionOwner;
    endpoint?: { origin: string; region?: string };
    credentialRef?: SecretReference;
    /** One-time input consumed by the daemon credential broker; never persisted or projected. */
    credentialValue?: string;
    governance?: Record<string, unknown>;
  };
  probeProviderConnection: {
    organizationId: string;
    connectionId: string;
    expectedRevision: string;
  };
  rotateProviderCredential: {
    organizationId: string;
    connectionId: string;
    expectedRevision: string;
    credentialValue: string;
  };
  revokeProviderCredential: {
    organizationId: string;
    connectionId: string;
    expectedRevision: string;
  };
  createModelRoute: {
    organizationId: string;
    name: string;
    purposes?: string[];
    selectors?: Array<Record<string, unknown>>;
    candidates: ModelRouteCandidate[];
    policy?: Record<string, unknown>;
  };
  revokeProviderConnection: {
    organizationId: string;
    connectionId: string;
    expectedRevision: string;
    reason?: string;
  };
  saveEnvironmentAccessBinding: Omit<EnvironmentAccessBinding, 'id' | 'revision'> & {
    id?: string;
    revision?: number;
  };
  issueRunnerEnrollment: {
    organizationId: string;
    environmentId: string;
    poolIds?: string[];
    projectIds?: string[];
    authorityCeiling?: 'contained' | 'trusted';
    expectedPlatform?: { platform: string; architecture: string };
    expiresInSeconds?: number;
  };
  redeemRunnerEnrollment: {
    token: string;
    organizationId: string;
    environmentId: string;
    name: string;
    repository: string;
    accessMode?: 'contained' | 'trusted';
    attestation: {
      platform: string;
      architecture: string;
      tools: string[];
      tags?: string[];
      maxConcurrent?: number;
    };
  };
  revokeRunnerEnrollment: { id: string; organizationId: string; revision: number };
  rotateRunnerIdentity: { runnerId: string; organizationId: string; revision: number };
  revokeRunnerIdentity: { runnerId: string; organizationId: string; revision: number };
  configure: SessionTarget & {
    runnerId?: string;
    workflow?: string | true;
    workingDirectory?: string;
  };
  connectRemote: { host: string; repository: string; projectIds: string[] };
  continueWorkflow: SessionTarget & { instance: string };
  createBoardFromTemplate: { templateId: string; name: string; projectIds: string[] };
  createConversation: RequestIdentity & {
    title?: string;
    projectId?: string;
    placement?: Placement;
  };
  /** Rename, pin or archive a chat; only the fields given change. */
  updateChat: { conversationId: string; title?: string; pinned?: boolean; archived?: boolean };
  /** Delete a quiet chat and its history. */
  deleteChat: { conversationId: string };
  createTicket: RequestIdentity & {
    projectId: string;
    title: string;
    boardId?: string;
    destination?: string;
    description?: string;
    status?: string;
    label?: string;
    agent?: string;
    priority?: 'Low' | 'Medium' | 'High';
    customFields?: Record<string, string | number | boolean | null>;
    /** One of the project's work types; otherwise Sub-task under a parent, else the board's type. */
    workType?: string;
    /** Creates the ticket as a sub-task of this ticket in the same project. */
    parentId?: number;
  };
  createRelatedTicket: RequestIdentity & {
    sourceTicketId: number;
    sourceRevision: number;
    title: string;
    description?: string;
    boardId?: string;
    status?: string;
    kind?: string;
  };
  linkTickets: {
    sourceTicketId: number;
    sourceRevision: number;
    targetTicketId: number;
    targetRevision: number;
    kind?: string;
  };
  unlinkTickets: { relationId: string; sourceRevision: number };
  addTicketComment: { ticketId: number; body: string; requestId: string };
  editTicketComment: { entryId: string; body: string };
  deleteTicketComment: { entryId: string };
  readTicketActivity: { ticketId: number; beforeSequence: number };
  dismissMention: { id: string };
  /** Where this tab is now; neither target means it left. Send again every few seconds to stay present. */
  setPresence: { ticketId?: number; pageId?: string; editing?: 'description' | 'page' };
  /** A one-time code, valid ten minutes, that lets one AI app (Claude, ChatGPT) connect as you. */
  createConnectionCode: Record<string, never>;
  /** Ends one connected AI app's access at once. With organizationId, an admin ends a member's. */
  disconnectConnectedApp: { id: string; organizationId?: string };
  /** What AI apps may do with the organization's projects (organization admins). */
  setAiAppAccess: { organizationId: string; access: AiAppAccess };
  /** Reads a plugin from a git URL or runner folder and says what it contains, without adding it. */
  inspectPlugin: { runnerId: string; source: PluginSource };
  /** Adds a plugin to the organization, copied to the runner and pinned to that exact version. */
  installPlugin: { runnerId: string; source: PluginSource; trusted: boolean };
  removePlugin: { pluginId: string };
  setPluginEnabled: { pluginId: string; enabled: boolean };
  setPluginSandbox: { pluginId: string; sandbox: 'contained' | 'host' };
  setPluginPlace: { pluginId: string; place: PluginPlace; enabled: boolean };
  addPluginCatalog: { runnerId: string; source: PluginSource };
  refreshPluginCatalog: { catalogId: string };
  removePluginCatalog: { catalogId: string };
  setPluginPolicy: { onlyCatalogs: boolean };
  /** A plugin's panel on a ticket or a workflow run: name exactly one. */
  openPluginSurface: { pluginId: string; ticketId?: number; workflowRunId?: string };
  callPluginSurfaceTool: {
    pluginId: string;
    ticketId?: number;
    workflowRunId?: string;
    name: string;
    arguments?: Record<string, unknown>;
    confirmed?: boolean;
  };
  /** Signs the person in to a plugin's remote server; the result is the address to open. */
  startPluginSignIn: { pluginId: string; server: string; origin?: string };
  finishPluginSignIn: { state: string; code?: string; error?: string };
  disconnectPluginSignIn: { pluginId: string; server: string };
  /** The app identity people sign in with; an empty clientId removes it. */
  setPluginSignInClient: {
    pluginId: string;
    server: string;
    clientId?: string;
    clientSecret?: string;
  };
  /** A new secret needs projectId, name and value; an update names id and revision and may leave value out. */
  saveProjectSecret: {
    id?: string;
    revision?: number;
    projectId?: string;
    name?: string;
    value?: string;
    environmentIds?: string[];
  };
  deleteProjectSecret: { id: string };
  saveSprint: {
    id?: string;
    projectId?: string;
    name?: string;
    goal?: string;
    startDate?: string | null;
    endDate?: string | null;
  };
  deleteSprint: { id: string };
  startSprint: { id: string };
  /** Open tickets move to moveTo, a planned sprint, or to the backlog when it is null. */
  completeSprint: { id: string; moveTo?: string | null };
  saveTicketConnection: Partial<Pick<TicketConnection, 'id' | 'revision' | 'enabled'>> &
    Pick<TicketConnection, 'organizationId' | 'name'> &
    (
      | {
          provider: 'linear';
          teamId: string;
          credentialEnv: string;
          scope?: import('./model/work').SourceScope;
        }
      | {
          provider: 'clickup';
          listId: string;
          credentialEnv: string;
          scope?: import('./model/work').SourceScope;
          workspaceId?: string;
        }
      | {
          provider: 'github-issues';
          repository: string;
          projectNumber?: number;
          credentialEnv: string;
        }
      | { provider: 'custom-http'; manifest: import('./model/work').TicketSourceManifest }
    );
  deleteTicketConnection: { id: string; revision: number };
  probeTicketConnection: { id: string };
  saveSourceMapping: {
    id: string;
    revision: number;
    statusMap?: Record<string, string>;
    statusTargets?: Record<string, string>;
    statusMode?: 'two-way' | 'source';
    typeMap?: Record<string, string>;
    levelMap?: Record<string, string>;
  };
  browseTicketSource: {
    organizationId: string;
    provider: 'linear' | 'clickup';
    credentialEnv: string;
    parent?: import('./model/work').SourceContainer;
  };
  saveGithubConnection: Partial<Pick<GithubConnection, 'id' | 'revision' | 'enabled'>> &
    Pick<GithubConnection, 'organizationId' | 'name' | 'repositories' | 'credentialEnv'>;
  deleteGithubConnection: { id: string; revision: number };
  probeGithubConnection: { id: string };
  syncGithubConnection: { id: string };
  linkPullRequest: { ticketId: number; connectionId: string; repository: string; number: number };
  unlinkPullRequest: { id: string };
  pullRequestDiff: { id: string };
  reviewPullRequest: {
    id: string;
    decision: 'approve' | 'requestChanges';
    headSha: string;
    body?: string;
  };
  /** `model` is the model that fixes failed checks; needed to turn it on. */
  setAutoMerge: { id: string; on: boolean; model?: string };
  saveProductionSource: {
    projectId: string;
    revision?: number;
    errors?: Omit<ProductionErrorSettings, 'host'> & { host?: string };
    deploys?: ProductionDeploySettings;
    alerts?: ProductionAlertSettings;
  };
  deleteProductionSource: { projectId: string; revision: number };
  probeProductionSource: { projectId: string };
  productionErrors: {
    projectId: string;
    environment?: string;
    period?: '1h' | '24h' | '7d' | '14d';
  };
  productionError: { projectId: string; issueId: string };
  createTicketFromError: { projectId: string; issueId: string };
  productionDeploys: { projectId: string };
  productionAlerts: { projectId: string };
  createTicketFromAlert: { projectId: string; alertId: string };
  previewExternalTickets: { connectionId: string; projectId: string; limit?: number };
  publishTicket: RequestIdentity & { ticketId: number; revision: number; connectionId: string };
  reconcileTicketPublish: {
    ticketId: number;
    revision: number;
    remoteId?: string;
    confirmNotCreated?: true;
  };
  syncExternalTicket: {
    ticketId: number;
    revision: number;
    connectionId: string;
    resolution?: 'local' | 'remote';
  };
  syncExternalTicketThread: { ticketId: number; connectionId: string };
  postExternalTicketReply: RequestIdentity & {
    ticketId: number;
    connectionId: string;
    body: string;
  };
  setExternalTicketStatus: RequestIdentity & {
    ticketId: number;
    connectionId: string;
    status: string;
    evidenceReplyRequestId?: string;
  };
  reconcileExternalTicketReply: { requestId: string; remoteId?: string; confirmNotPosted?: true };
  importExternalTickets: { connectionId: string; projectId: string; limit?: number };
  saveTicketImportBinding: {
    id?: string;
    revision?: number;
    connectionId: string;
    projectId: string;
    name: string;
    workType: string;
    enabled?: boolean;
    pollIntervalMinutes?: number;
  };
  syncTicketImportBinding: { id: string; limit?: number };
  decide: SessionTarget & {
    approvalId: string;
    /** `allow_chat` answers an access request only. */
    decision?: 'allow_once' | 'allow_chat' | 'allow_always' | 'deny';
    allow?: boolean;
    /** For a site request: just that site, or all sites. */
    breadth?: 'site' | 'all';
  };
  setChatAccess: SessionTarget & { access: import('./model/execution').AgentAccess };
  closeBrowser: SessionTarget;
  /** Turns an added plugin or MCP server on or off for this chat. */
  setChatConnector: SessionTarget & { pluginId: string; on: boolean };
  openPluginWidget: SessionTarget & { callId: string };
  callPluginWidgetTool: SessionTarget & {
    callId: string;
    name: string;
    arguments?: Record<string, unknown>;
    confirmed?: boolean;
  };
  setChatOptions: SessionTarget & { effort?: 'low' | 'medium' | 'high' | null; plan?: boolean };
  /** You take the browser from the agent, or give it back. */
  controlBrowser: SessionTarget & { take: boolean };
  /** Your click, typing, key, scroll or navigation in the browser; x and y are 0 to 1 across the page. */
  browserInput: SessionTarget & {
    kind: 'click' | 'type' | 'key' | 'scroll' | 'back' | 'forward' | 'reload';
    x?: number;
    y?: number;
    text?: string;
    key?: string;
    dy?: number;
  };
  deleteBoard: { id: string; revision: number };
  deleteBoardTemplate: { id: string; revision: number };
  diff: SessionTarget;
  discardMessage: SessionTarget & RequestIdentity;
  ensure: { taskId: string | number; title?: string; description?: string };
  inspectSkillMutation: ({ sourceId: string } | { rootId: string; relativeDirectory: string }) & {
    runnerId?: string;
    workspaceId?: string;
  };
  reconcileSkillMutation: ({ sourceId: string } | { rootId: string; relativeDirectory: string }) & {
    runnerId?: string;
    workspaceId?: string;
    requestId: string;
    expectedDigest: string | null;
  };
  registerSkillRoot: {
    scope: SkillScope;
    runnerId: string;
    path: string;
    executionIdentity: string;
    writable: boolean;
    projectId?: string;
    repositoryId?: string;
    relevancePath?: string;
    allowSymlinks?: boolean;
    provenance?: SkillRoot['provenance'];
    trusted?: boolean;
  };
  updateSkillRoot: {
    rootId: string;
    expectedRevision: number;
    readable?: boolean;
    writable?: boolean;
    trusted?: boolean;
  };
  unregisterSkillRoot: { rootId: string; expectedRevision: number };
  catalogueSkills: {
    scope?: SkillScope;
    runnerId?: string;
    workspaceId?: string;
    projectId?: string;
    workingDirectory?: string;
  };
  refreshSkills: {
    scope?: SkillScope;
    runnerId?: string;
    workspaceId?: string;
    projectId?: string;
    workingDirectory?: string;
  };
  readSkillSource: { sourceId: string; runnerId?: string; workspaceId?: string };
  saveSkillSource: {
    sourceId: string;
    runnerId?: string;
    workspaceId?: string;
    expectedDigest: string;
    files: SkillFile[];
    requestId?: string;
    trusted?: boolean;
  };
  createSkillSource: {
    rootId: string;
    relativeDirectory: string;
    files: SkillFile[];
    trusted: boolean;
    requestId?: string;
  };
  captureSkillSelections: {
    selections: SkillSelection[];
    runnerId?: string;
    workspaceId?: string;
    workingDirectory?: string;
  };
  provisionSkillSnapshot: {
    snapshotId: string;
    targetRootId: string;
    relativeDirectory: string;
    trusted: boolean;
    requestId: string;
  };
  saveStoredSkillToFolder: {
    name: string;
    version: number;
    rootId: string;
    relativeDirectory: string;
    trusted: boolean;
    requestId?: string;
  };
  exportSkill: { name: string; version?: number; organizationId?: string };
  heartbeat: SessionTarget;
  importTickets: {
    projectId: string;
    tickets: Array<Partial<Ticket> & Pick<Ticket, 'id' | 'title'>>;
  };
  linkTicket: SessionTarget & { ticketId: number };
  openTerminal: SessionTarget & {
    command?: string;
    cols?: number;
    rows?: number;
    timeoutMs?: number;
  };
  openTicketConversation: RequestIdentity & { ticketId: number };
  /** The caller's own workspace of a project's repository, created on first use and controlled by the calling client. */
  /** Opens `runnerId`'s folder when given; otherwise the folder you had open. */
  openCode: { projectId: string; runnerId?: string };
  trustCode: { projectId: string; trusted: boolean };
  /**
   * One folder of a code workspace, its root when `path` is left out. With `worktree` (a path
   * from `listWorktrees`), that folder of that worktree of the repository instead, read-only.
   */
  listFiles: SessionTarget & { path?: string; worktree?: string };
  readFile: SessionTarget & { path: string; worktree?: string };
  /** The repository's other worktrees, such as the main checkout or ones Codex made, as VS Code lists them. */
  listWorktrees: SessionTarget;
  /** Quick Open: paths of files whose names hold the query's letters in order, at most 1,000. */
  findFiles: SessionTarget & { query: string };
  /**
   * Find in Files: lines matching `query` (text, or a regular expression with `regex`), at
   * most 500. `glob` limits it to some files, such as `src/**` or `*.ts`.
   */
  searchFiles: SessionTarget & {
    query: string;
    regex?: boolean;
    caseSensitive?: boolean;
    glob?: string;
  };
  /** `baseHash` is the hash the file had when read, empty for a new file. */
  writeFile: SessionTarget & { path: string; content: string; baseHash: string };
  /** New folder, rename or move (`to`), and delete of a file or folder, from Code's explorer. */
  changeFiles: SessionTarget & {
    operation: 'mkdir' | 'move' | 'delete';
    path: string;
    to?: string;
  };
  /** Commits every change in a code workspace, as VS Code does when nothing is staged. */
  commitCode: SessionTarget & { message: string };
  /** Pushes a code workspace's branch, publishing it to origin the first time. */
  pushCode: SessionTarget;
  /**
   * Starts the code workspace's language server for a language, replacing an earlier one.
   * `plugin` starts that plugin's own server (its lspServers) instead, for files of `language`.
   */
  openLanguageServer: SessionTarget & {
    language: string;
    plugin?: { pluginId: string; server: string };
  };
  /** JSON-RPC messages for the server, in order. */
  sendLanguageServer: SessionTarget & { serverId: string; messages: string[] };
  /** What the server said after `cursor`, waiting up to `waitMs` (at most 25 s) for it. */
  readLanguageServer: SessionTarget & { serverId: string; cursor?: number; waitMs?: number };
  stopLanguageServer: SessionTarget & { serverId: string };
  /** Databases the repository points at, which Data's Connect offers. */
  findDatabases: SessionTarget;
  /** The tables and views of the project's database, run through the caller's code workspace. */
  dataTables: SessionTarget;
  /** 50 rows of a table, from `offset`. */
  dataTable: SessionTarget & {
    table: DataTableRef;
    filter?: DataFilter;
    sort?: DataSort;
    offset?: number;
  };
  dataStructure: SessionTarget & { table: DataTableRef };
  /** One statement; read-only unless the project's database allows writes. */
  runQuery: SessionTarget & { sql: string };
  /** `database: null` disconnects. */
  setProjectDatabase: { projectId: string; revision: number; database: ProjectDatabase | null };
  /** Opens a preview of an app listening on `port` on the runner; `path` defaults to /. */
  openPreview: SessionTarget & { port: number; path?: string };
  /**
   * Opens a service the runner's owner declared beside the runner (CONVOY_RUNNER_SERVICES),
   * such as a system viewer. Unlike a preview it isn't started from the workspace, so a
   * contained workspace can open it too.
   */
  openService: SessionTarget & { service: string; path?: string };
  /** Starts (or finds) a plugin's view for this folder on its runner and serves it as a preview is. */
  openPluginView: SessionTarget & { pluginId: string; view: string; path?: string; host?: string };
  /** Runs a plugin's palette command: its tool, with the open file, line and word filled in. */
  runPluginCommand: SessionTarget & {
    pluginId: string;
    command: string;
    context?: { file?: string; line?: number; symbol?: string };
  };
  /** Saves a new query, or renames and updates the one with `id`. */
  saveDataQuery: { projectId: string; id?: string; name: string; sql: string };
  deleteDataQuery: { projectId: string; id: string };
  pauseWorkflow: SessionTarget;
  probeModel: { model: string };
  probeRunner: { runnerId: string };
  publishInstruction: {
    organizationId?: string;
    scope: 'organization' | 'user' | 'project' | 'skill' | 'environment' | 'task';
    target?: string;
    projectId?: string;
    name: string;
    content: string;
  };
  publishProfile: {
    skillSelections?: SkillSelection[];
    knowledge?: import('./model/knowledge').KnowledgeSelection;
    loadWorkspaceAgentsMd?: boolean;
    organizationId?: string;
    projectId?: string;
    id?: string;
    name: string;
    tools: string[];
    skills: Array<{ name: string; version: number }>;
    baseVersion?: number;
  };
  publishSkill: {
    organizationId?: string;
    projectId?: string;
    files: Record<string, string>;
    trusted: boolean;
    baseVersion?: number;
    source?: string;
  };
  removeApprovalRule: { ruleId: string };
  removeTicketFile: { taskId: number; revision: number; attachmentId: string };
  resetVerificationRuntime: SessionTarget & { runtimeId: string; generation: number };
  readCommandOutput: SessionTarget & { commandId: string; cursor?: number };
  /** `raw` returns the bytes as base64 `data`, escape codes included, for a browser terminal. */
  readTerminalOutput: SessionTarget & { terminalId: string; cursor?: number; raw?: boolean };
  /** Keystrokes typed into a terminal, sent as they are. */
  writeTerminal: SessionTarget & { terminalId: string; input: string };
  resizeTerminal: SessionTarget & { terminalId: string; cols: number; rows: number };
  renewChannelGrant: SessionTarget & {
    id: string;
    revision: number;
    expiresInSeconds?: number;
  };
  revokeChannelGrant: SessionTarget & { id: string; revision: number };
  reconcileAssignment: SessionTarget & { token: string; confirmStopped: true };
  reconcileWorkflowEffect: SessionTarget & {
    instance: string;
    effectKey: string;
    resolution: 'applied' | 'not_applied';
    result?: unknown;
  };
  registerRunner: {
    organizationId?: string;
    environmentId?: string;
    kind?: 'local' | 'ssh';
    host?: string;
    name: string;
    repository: string;
    projectIds?: string[];
    accessMode?: Runner['accessMode'];
  };
  release: SessionTarget;
  releaseTicket: SessionTarget;
  rememberContext: SessionTarget & { summary: string };
  requestChanges: SessionTarget & { instance: string; feedback: string };
  confirmProofAsk: SessionTarget & { ask: number };
  requestExecution: SessionTarget & {
    ticketId: number;
    mode: 'continue' | 'delegate' | 'queue';
    brief?: string;
    requestId?: string;
  };
  resumeSession: SessionTarget & RequestIdentity & { acknowledge?: boolean };
  retryAutomationDecision: SessionTarget & { triggerKey: string };
  reviseSubmission: SessionTarget & { instance: string; feedback: string };
  runTicket: RequestIdentity & {
    ticketId: number;
    revision: number;
    workflowId: string;
    workflowVersion: number;
    model: string;
    mode: 'new' | 'continue';
    sessionId?: string;
    placement?: Placement;
    profile?: ProfileReference | null;
  };
  saveBoard: BoardDefinition;
  saveBoardTemplate: BoardTemplateDefinition;
  saveEnvironment: Partial<
    Pick<Environment, 'id' | 'organizationId' | 'revision' | 'enabled' | 'maxConcurrent' | 'tags'>
  > &
    Pick<Environment, 'name' | 'kind'> & { host?: string };
  saveProject: Partial<
    Pick<Project, 'id' | 'organizationId' | 'teamId' | 'revision' | 'description' | 'runtime'>
  > &
    Pick<Project, 'name'>;
  saveRunnerPool: Partial<Pick<RunnerPool, 'id' | 'revision'>> &
    Pick<RunnerPool, 'name' | 'runnerIds'> & { organizationId?: string };
  saveWorkflow: {
    workflow: WorkflowDefinition;
    organizationId?: string;
    teamId?: string;
    projectId?: string;
    baseVersion?: number;
    makeDefault?: boolean;
  };
  saveWorkflowDraft: {
    workflow: WorkflowDefinition;
    organizationId?: string;
    teamId?: string;
    projectId?: string;
    revision: number;
  };
  saveAutomation: {
    organizationId: string;
    rule: Omit<
      AutomationRule,
      'id' | 'organizationId' | 'principal' | 'revision' | 'migratedFrom'
    > & { id?: string };
    revision: number;
  };
  deleteAutomation: { id: string; revision: number };
  sendMessage: SessionTarget &
    RequestIdentity & {
      text: string;
      model: string;
      mode?: 'queue' | 'interrupt';
      attachmentIds?: string[];
      /** Files, tickets and wiki pages picked with @; the model is told how to open each. */
      mentions?: ChatMention[];
    };
  /** Put the chat and the agent's files back to just before one of your messages. */
  rewindChat: SessionTarget & { seq: number };
  /** A side question about the chat, answered without joining it. */
  askAside: SessionTarget & { question: string; model?: string };
  /** One short next message to offer in the composer after the latest reply. */
  suggestNext: SessionTarget;
  /** Replace one of your messages, dropping everything after it, and send it again. */
  editMessage: SessionTarget &
    RequestIdentity & {
      seq: number;
      text: string;
      model: string;
      attachmentIds?: string[];
    };
  setBoardPlacement: {
    boardId: string;
    ticketId: number;
    revision: number;
    placement: Pick<BoardPlacement, 'columnId'>;
  };
  setCapabilityProfile: SessionTarget & { profile: ProfileReference | null };
  setPlacement: ({ taskId: number } | { projectId: string }) & Revision & { placement: Placement };
  setExecutionProfile: ({ taskId: number } | { projectId: string }) &
    Revision & {
      profile: ExecutionProfileId | 'inherit';
    };
  setAgentAccessLimit: Revision & {
    projectId: string;
    accessLimit: import('./model/execution').AgentAccess;
  };
  addApprovedSite: Revision & { projectId: string; site: string };
  removeApprovedSite: Revision & { projectId: string; site: string };
  saveMemory: {
    id?: string;
    revision?: number;
    scope?: import('./model/memory').MemoryScope;
    title: string;
    useWhen: string;
    body: string;
  };
  deleteMemory: { id: string };
  restoreMemory: { id: string; revision: number };
  keepMemorySuggestion: { id: string };
  dismissMemorySuggestion: { id: string };
  setMemoryPolicy: {
    scope: import('./model/memory').MemoryScope;
    agents: 'update' | 'suggest' | 'read';
  };
  saveScheduledTask: {
    projectId: string;
    revision?: number;
    task: Pick<
      import('./model/work').ScheduledTask,
      'name' | 'prompt' | 'model' | 'schedule' | 'enabled'
    > & { id?: string };
  };
  deleteScheduledTask: { projectId: string; id: string };
  runScheduledTask: { projectId: string; id: string };
  setProjectProfile: {
    projectId: string;
    profile: ProfileReference | null;
    expected?: ProfileReference | null;
  };
  setScheduler: { organizationId?: string; maxConcurrent: number };
  setWorkflowCompositionPolicy: {
    organizationId: string;
    projectId?: string;
    baseRevision: number;
    limits: WorkflowCompositionLimits;
  };
  setToolEnabled: {
    organizationId?: string;
    projectId?: string;
    id: string;
    enabled: boolean;
  };
  start: SessionTarget & RequestIdentity & { text: string; model: string };
  startWorkflow: SessionTarget;
  startWorkflowRun: {
    projectId: string;
    workflowId: string;
    workflowVersion: number;
    activeTicketId?: number;
    runInput?: Record<string, unknown>;
  };
  prepareWorkflowActivity: { workflowRunId: string; gateInstance: string; targetNodeId: string };
  submitWorkflowHumanResponse: {
    workflowRunId: string;
    instance: string;
    values: Record<string, unknown>;
  };
  prepareWorkflowHumanReview: {
    workflowRunId: string;
    instance: string;
    responseId: string;
    outcomeId: string;
    targetNodeId?: string;
  };
  captureWorkflowEvidence: {
    workflowRunId: string;
    instance: string;
    producer: 'document' | 'api_snapshot' | 'activity_receipt';
    name: string;
    mime: string;
    data: string;
    nodeId?: string;
    attemptInstance?: string;
  };
  captureWorkflowActivityReceipt: {
    workflowRunId: string;
    nodeId: string;
    attemptInstance: string;
  };
  readWorkflowEvidence: { workflowRunId: string; evidenceId: string };
  getWorkflowRun: { workflowRunId: string; compositionOffset?: number };
  getWorkflowRunResult: { workflowRunId: string };
  reconcileWorkflowRun: {
    workflowRunId: string;
    instance: string;
    effectKey: string;
    resolution: 'applied' | 'not_applied';
    result?: Record<string, unknown>;
  };
  claimWorkflowRun: { workflowRunId: string; label?: string };
  releaseWorkflowRun: { workflowRunId: string };
  decideWorkflowRun: {
    workflowRunId: string;
    instance: string;
    decision?: 'approve' | 'requestChanges' | 'request_changes';
    outcomeId?: string;
    responseId?: string;
    reviewedMaterialDigest?: string;
    feedback?: string;
    activityReservationId?: string;
    activityReservationDigest?: string;
  };
  continueWorkflowRun: { workflowRunId: string; instance: string };
  cancelWorkflowRun: { workflowRunId: string };
  submitWorkflowEvent: {
    descriptorId: string;
    descriptorRevision?: number;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    projectId?: string;
    resourceRef?: { kind: string; id: string };
  };
  retryWorkflowEventDecision: { decisionKey: string };
  saveWorkflowSchedule: {
    id?: string;
    revision?: number;
    name: string;
    projectId: string;
    workflowId: string;
    workflowVersion: number;
    runInput?: Record<string, unknown>;
    schedule: Record<string, unknown>;
    missedFirePolicy: 'skip' | 'coalesce_once' | { catchUp: { maxFirings: number } };
    enabled: boolean;
    /** Skip a firing while a run this schedule started is still going, so one runs at a time. */
    skipWhileRunning?: boolean;
  };
  saveWorkflowWebhookBinding: {
    id?: string;
    revision?: number;
    name: string;
    descriptorId: string;
    descriptorRevision: number;
    projectId: string;
    servicePrincipalId: string;
    eventIdPath: string;
    fieldMap: { targetPath: string; sourcePath: string }[];
    enabled: boolean;
  };
  deleteWorkflowSchedule: { id: string; revision: number };
  revokeWorkflowWebhookBinding: { id: string; revision: number };
  stop: SessionTarget;
  stopCommand: SessionTarget & { commandId: string };
  stopTerminal: SessionTarget & { terminalId: string };
  terminalConnection: SessionTarget & { terminalId: string };
  terminalStatus: SessionTarget & { terminalId: string };
  updateRunner: Pick<
    Runner,
    'revision' | 'name' | 'maxConcurrent' | 'enabled' | 'tags' | 'projectIds'
  > &
    Partial<Pick<Runner, 'accessMode' | 'organizationId' | 'draining'>> & {
      runnerId: string;
      id?: string;
    };
  updateTicket: {
    taskId: number;
    revision: number;
    patch: Partial<
      Pick<
        Ticket,
        'title' | 'description' | 'status' | 'label' | 'agent' | 'priority' | 'customFields'
      >
    > & {
      assignee?: import('./model/work').TicketAssignee;
      reviewerId?: string | null;
      sprintId?: string | null;
      parentId?: number | null;
      startDate?: string | null;
      dueDate?: string | null;
      workType?: string;
    };
  };
  saveWorkTypes: { projectId: string; workTypes: import('./model/work').WorkType[] };
  validateSkill: { files: Record<string, string> };
};

export type RuntimeAction = keyof RuntimeCommandInputMap;
export type RuntimeCommand<Action extends RuntimeAction = RuntimeAction> =
  Action extends RuntimeAction
    ? { action: Action; client: string } & SessionTarget & RuntimeCommandInputMap[Action]
    : never;

type RuntimeCommandKnownResults = {
  prepareWorkflowActivity: import('./model/workflows').WorkflowActivityReservation;
  submitWorkflowHumanResponse: import('./model/workflows').WorkflowHumanResponse;
  prepareWorkflowHumanReview: import('./model/workflows').WorkflowHumanReview;
  captureWorkflowEvidence: import('./model/workflows').WorkflowEvidenceRef;
  readWorkflowEvidence: { evidence: import('./model/workflows').WorkflowEvidenceRef; data: string };
  startWorkflowRun: { workflowRunId: string };
  getWorkflowRun: import('./model/workflows').WorkflowRun;
  getWorkflowRunResult: { result: Record<string, unknown>; resultDigest: string };
  updateKnowledgeCollection: import('./model/knowledge').KnowledgeCollection;
  createProjectDataset: ProjectDataset;
  listProjectDatasets: ProjectDataset[];
  getDatasetRecord: { found: true; record: DatasetRecord } | { found: false };
  listDatasetRecords: { records: DatasetRecord[]; afterKey?: string };
  putDatasetRecord: {
    key: string;
    revision: number;
    outcome: 'written' | 'unchanged' | 'conflict';
  };
  createKnowledgeCollection: import('./model/knowledge').KnowledgeCollection;
  setKnowledgeCollectionState: import('./model/knowledge').KnowledgeCollection;
  saveKnowledgeDraft: import('./model/knowledge').KnowledgePage;
  publishKnowledgePage: import('./model/knowledge').KnowledgePage;
  setKnowledgePageState: import('./model/knowledge').KnowledgePage;
  moveKnowledgePage: import('./model/knowledge').KnowledgePage;
  listKnowledgePages: {
    pages: import('./model/knowledge').KnowledgePageSummary[];
    hasMore: boolean;
  };
  readKnowledgePage:
    import('./model/knowledge').KnowledgeRead | import('./model/knowledge').KnowledgePage;
  searchKnowledge: { results: import('./model/knowledge').KnowledgeHit[]; hasMore: boolean };
  acceptInvitation: Membership;
  attachContext: ContextFile;
  attachTicketFile: Ticket;
  attachProjectFile: Project;
  removeProjectFile: Project;
  connectRemote: { runnerId: string; existing?: boolean };
  createInvitation: { invitation: OrganizationInvitation; token: string };
  createTeam: Team;
  createBoardFromTemplate: Board;
  createConversation: Conversation;
  updateChat: Conversation;
  askAside: { answer: string };
  suggestNext: { suggestion: string | null };
  rewindChat: {
    text: string;
    attachments: import('./model/session').ContextFile[];
    restored?: number;
    removed?: number;
  };
  deleteChat: { deleted: string };
  createWorkloadIdentity: WorkloadIdentity;
  revokeWorkloadIdentity: WorkloadIdentity;
  createServicePrincipal: { servicePrincipal: ServicePrincipal; credential: string };
  rotateServicePrincipalCredential: {
    servicePrincipal: ServicePrincipal;
    credential: string;
  };
  revokeServicePrincipal: ServicePrincipal;
  createTicket: Ticket;
  createRelatedTicket: Ticket;
  linkTickets: import('./model/work').TicketRelation;
  unlinkTickets: { relationId: string };
  addTicketComment: import('./model/work').TicketActivityEntry;
  editTicketComment: import('./model/work').TicketActivityEntry;
  deleteTicketComment: import('./model/work').TicketActivityEntry;
  readTicketActivity: { entries: import('./model/work').TicketActivityEntry[] };
  dismissMention: import('./model/work').Mention;
  setPresence: undefined;
  createConnectionCode: { code: string; expiresAt: string };
  disconnectConnectedApp: { ok: true };
  setAiAppAccess: { organizationId: string; access: AiAppAccess };
  inspectPlugin: PluginContents;
  installPlugin: InstalledPlugin;
  removePlugin: { removed: boolean };
  setPluginEnabled: InstalledPlugin;
  setPluginSandbox: InstalledPlugin;
  setPluginPlace: InstalledPlugin;
  addPluginCatalog: PluginCatalog;
  refreshPluginCatalog: PluginCatalog;
  removePluginCatalog: { removed: boolean };
  setPluginPolicy: { onlyCatalogs: boolean };
  openPluginSurface: PluginWidget;
  startPluginSignIn: { url: string };
  finishPluginSignIn: { pluginId: string; server: string; connected: boolean };
  disconnectPluginSignIn: { pluginId: string; server: string; connected: boolean };
  setPluginSignInClient: { pluginId: string; server: string; clientConfigured: boolean };
  callPluginSurfaceTool: Record<string, unknown>;
  saveProjectSecret: import('./model/work').ProjectSecret;
  deleteProjectSecret: { id: string; deleted: true };
  saveSprint: import('./model/work').Sprint;
  deleteSprint: { id: string };
  saveWorkTypes: import('./model/work').WorkType[];
  startSprint: import('./model/work').Sprint;
  completeSprint: { sprint: import('./model/work').Sprint; moved: number };
  saveTicketConnection: TicketConnection;
  deleteTicketConnection: { id: string; deleted: true };
  saveSourceMapping: TicketConnection;
  browseTicketSource: { items: import('./model/work').SourceContainer[] };
  saveGithubConnection: GithubConnection;
  deleteGithubConnection: { id: string; deleted: true };
  probeGithubConnection: { login: string; repositoryCount: number };
  syncGithubConnection: { id: string; lastSyncedAt?: string };
  linkPullRequest: PullRequestLink;
  unlinkPullRequest: { id: string; deleted: true };
  pullRequestDiff: { id: string; headSha: string; diff: string };
  reviewPullRequest: PullRequestLink;
  setAutoMerge: PullRequestLink & { stoppedSessionId?: string };
  saveProductionSource: ProductionSource;
  deleteProductionSource: { projectId: string; deleted: true };
  probeProductionSource: {
    errors?: { projectCount: number };
    alerts?: { version: string };
    deploys?: { ok: true };
  };
  productionErrors: { errors: ProductionError[] };
  productionError: ProductionErrorDetail;
  createTicketFromError: Ticket;
  productionDeploys: { deploys: ProductionDeploy[] };
  productionAlerts: { alerts: ProductionAlert[] };
  createTicketFromAlert: Ticket;
  probeTicketConnection: {
    sourceName: string;
    itemCount?: number;
    sample?: { remoteId: string; remoteKey: string; title: string; description: string };
  };
  previewExternalTickets: {
    wouldImport: number;
    wouldUpdate: number;
    unchanged: number;
    sample?: { remoteId: string; remoteKey: string; title: string; description: string };
  };
  publishTicket: Ticket;
  reconcileTicketPublish: Ticket;
  syncExternalTicket: Ticket;
  importExternalTickets: { imported: number; updated: number };
  saveTicketImportBinding: import('./model/work').TicketImportBinding;
  syncTicketImportBinding: { imported: number; updated: number; complete: boolean; pages: number };
  inspectSkillMutation: {
    status: 'observed' | 'uncertain';
    pending?: { requestId: string };
    current?: { digest: string; files: SkillFile[] } | null;
    diagnostic?: string;
  };
  reconcileSkillMutation: { status: string; digest?: string };
  registerSkillRoot: SkillRoot;
  updateSkillRoot: SkillRoot;
  unregisterSkillRoot: { removed: boolean };
  catalogueSkills: SkillCatalogue;
  refreshSkills: SkillCatalogue;
  readSkillSource: {
    source: SkillSource;
    instance: SkillSourceInstance;
    files: SkillFile[];
    digest: string;
    writable: boolean;
  };
  saveSkillSource: {
    source: SkillSource;
    instance: SkillSourceInstance;
    files: SkillFile[];
    digest: string;
    writable: boolean;
  };
  createSkillSource: SkillSource;
  captureSkillSelections: SkillSnapshot[];
  provisionSkillSnapshot: SkillSource;
  saveStoredSkillToFolder: SkillSource;
  exportSkill: { files: Record<string, string>; source: string };
  importTickets: { imported: number; conflicts: number[] };
  openTicketConversation: Conversation;
  openCode: {
    sessionId: string;
    branch: string;
    /** The worktree's folder on its runner, for tools there that show a workspace (System view). */
    workspace: string;
    /** The runner the folder is on. */
    runnerId: string;
    /** Folders you opened in this project, latest first. */
    folders: { runnerId: string; path: string }[];
    /** Branches agents work on in the project, which Code opens read-only. */
    agentBranches: { sessionId: string; branch: string; title: string }[];
    /** What plugins add to Code in this folder: views, palette commands, language servers. */
    plugins: CodePlugin[];
    /**
     * Whether Code runs as you here: `trusted` with full access, `ask` until you trust the
     * folder (browse only), or `contained` on a runner that only runs code in a sandbox.
     */
    trust: CodeTrust;
  };
  trustCode: RuntimeCommandKnownResults['openCode'];
  /** Folders first, then files, each by name; `ignored` entries are gitignored. */
  listFiles: { entries: { name: string; folder: boolean; ignored: boolean }[]; truncated: boolean };
  readFile: { text: string; hash: string };
  listWorktrees: { worktrees: { path: string; branch: string }[] };
  findFiles: { paths: string[]; truncated: boolean };
  searchFiles: { hits: { path: string; line: number; text: string }[]; truncated: boolean };
  writeFile: { hash: string };
  changeFiles: { path: string };
  commitCode: { commit: string; sync: BranchSync };
  pushCode: { sync: BranchSync };
  /** `unavailable` when the runner has no server for the language. */
  openLanguageServer:
    | { serverId: string; rootUri: string; state: 'running' }
    | { state: 'unavailable'; language: string };
  sendLanguageServer: { accepted: number };
  readLanguageServer: {
    serverId: string;
    messages: string[];
    cursor: number;
    state: 'running' | 'stopping' | 'exited';
    error?: string;
  };
  stopLanguageServer: { serverId: string; state: 'exited' };
  findDatabases: { databases: FoundDatabase[] };
  dataTables: { tables: DataTableSummary[] };
  dataTable: DataPage;
  dataStructure: DataStructure;
  runQuery: DataQueryResult;
  setProjectDatabase: Project;
  /** `url` enters the preview once; `origin` is where the app is then served. */
  openPreview: { origin: string; url: string };
  openService: { origin: string; url: string };
  openPluginView: { origin: string; url: string; title: string };
  /** The tool's MCP result. */
  runPluginCommand: {
    content?: { type: string; text?: string }[];
    structuredContent?: unknown;
    isError?: boolean;
  };
  saveDataQuery: { queries: SavedDataQuery[] };
  deleteDataQuery: { queries: SavedDataQuery[] };
  publishProfile: CapabilityProfile;
  publishSkill: SkillRevision;
  resetVerificationRuntime: { id: string; generation: number; state: string };
  readCommandOutput: { text: string; cursor: number; hasMore: boolean };
  readTerminalOutput: { text?: string; data?: string; cursor: number; hasMore: boolean };
  openTerminal: { terminalId: string; state: string };
  /** The worktree's `git status --short` and diff against HEAD. */
  diff: { status: string; diff: string; truncated: boolean; sync?: BranchSync };
  writeTerminal: { terminalId: string };
  resizeTerminal: { terminalId: string; cols: number; rows: number };
  registerRunner: Runner;
  removeTicketFile: Ticket;
  saveBoard: Board;
  saveBoardTemplate: BoardTemplate;
  setBoardPlacement: {
    ticketId: number;
    boardId: string;
    placement: Pick<BoardPlacement, 'columnId'>;
    fromColumnId: string;
    toColumnId: string;
    ticketFieldsChanged: { field: string; from: unknown; to: unknown }[];
    revision: number;
  };
  saveEnvironment: Environment;
  saveProject: Project;
  saveRunnerPool: RunnerPool;
  saveWorkflow: WorkflowDefinition;
  saveWorkflowDraft: { workflow: WorkflowDefinition; revision: number };
  saveAutomation: AutomationRule;
  setPlacement: Project | Ticket;
  setExecutionProfile: Project | Ticket;
  setAgentAccessLimit: Project;
  setChatAccess: { access: import('./model/execution').AgentAccess };
  closeBrowser: undefined;
  setChatOptions: { effort: 'low' | 'medium' | 'high' | null; plan: boolean };
  setChatConnector: { pluginsOff: string[] };
  openPluginWidget: PluginWidget;
  callPluginWidgetTool: Record<string, unknown>;
  controlBrowser: undefined;
  browserInput: undefined;
  addApprovedSite: Project;
  removeApprovedSite: Project;
  saveMemory: import('./model/memory').MemoryDocument;
  deleteMemory: import('./model/memory').MemoryDocument;
  restoreMemory: import('./model/memory').MemoryDocument;
  keepMemorySuggestion: { id: string };
  dismissMemorySuggestion: { id: string };
  setMemoryPolicy: {
    scope: import('./model/memory').MemoryScope;
    agents: 'update' | 'suggest' | 'read';
  };
  saveScheduledTask: import('./model/work').ScheduledTask;
  deleteScheduledTask: { id: string };
  runScheduledTask: import('./model/work').ScheduledTaskRun;
  updateRunner: Runner;
  updateTicket: Ticket;
  validateSkill: SkillRevision;
};

export type RuntimeCommandResultMap = {
  [Action in RuntimeAction]: Action extends keyof RuntimeCommandKnownResults
    ? RuntimeCommandKnownResults[Action]
    : void;
};
export type CommandEnvelope<TResult = unknown> = { ok: true; result: TResult };
