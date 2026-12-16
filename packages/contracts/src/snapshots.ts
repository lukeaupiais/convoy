import type { AutomationCapabilities } from './model/automations';
import type { CapabilityState, PluginSignIn } from './model/capabilities';
import type {
  Environment,
  EnvironmentAccessBinding,
  CapacityRequest,
  CapacityStatus,
  ChannelGrant,
  Runner,
  RunnerEnrollment,
  RunnerPool,
} from './model/execution';
import type {
  ActiveContext,
  Deployment,
  Membership,
  Organization,
  OrganizationPolicy,
  Team,
  User,
  EnterpriseIdentityProvider,
} from './model/access';
import type {
  ModelOffering,
  ModelRoute,
  ProviderConnection,
  ProviderOutcome,
} from './model/providers';
import type { ApprovalRule, Instruction, Session } from './model/session';
import type {
  Board,
  BoardTemplate,
  Conversation,
  Project,
  ScheduledTask,
  Ticket,
  TicketConnection,
  TicketRelation,
  TicketImportBinding,
  TicketImportMembership,
  TicketThread,
  TicketReply,
  TicketStatusChange,
} from './model/work';
import type {
  WorkflowDefinition,
  WorkflowActivityDescriptor,
  AutomationRule,
  WorkflowEffect,
  AutomationDecision,
  AutomationDecisionFailure,
} from './model/workflows';
export type ModelCheck = { available: boolean; checkedAt: string; message?: string };
/** What AI apps may do with an organization's projects. */
export type AiAppAccess = 'off' | 'read' | 'write';
export type ConnectedApp = {
  id: string;
  name: string;
  access?: 'read' | 'write';
  connectedAt: string;
  refreshedAt?: string;
};
export type RuntimeSnapshot = {
  knowledgeCollections?: import('./model/knowledge').KnowledgeCollection[];
  deployment?: Deployment;
  currentUser?: User;
  /** AI apps (Claude, ChatGPT) connected to Convoy's MCP server as the current person. */
  connectedApps?: ConnectedApp[];
  /** Per plugin, per remote server: whether this person is signed in, and whether the workspace set a sign-in app. */
  pluginSignIns?: Record<string, Record<string, PluginSignIn>>;
  /** What AI apps may do with the active organization's projects. */
  aiAppAccess?: AiAppAccess;
  /** For organization admins: what AI apps may do there, and every member's connected apps. */
  aiAppAdministration?: {
    organizationId: string;
    access: AiAppAccess;
    apps: (ConnectedApp & { userId: string; userName: string })[];
  };
  /** The MCP server's address for AI apps, when this deployment publishes one. */
  connectorUrl?: string;
  activeContext?: ActiveContext;
  availableContexts?: import('./model/access').ContextSummary[];
  organizations?: Organization[];
  teams?: Team[];
  memberships?: Membership[];
  policies?: OrganizationPolicy[];
  identityProviders?: EnterpriseIdentityProvider[];
  providerConnections?: ProviderConnection[];
  modelOfferings?: ModelOffering[];
  modelRoutes?: ModelRoute[];
  providerOutcomes?: ProviderOutcome[];
  approvalRules: ApprovalRule[];
  capabilities?: CapabilityState;
  instructionOwners?: { organizationId: string; userId: string };
  conversations: Conversation[];
  scheduledTasks?: ScheduledTask[];
  memories?: import('./model/memory').MemoryDocument[];
  memorySuggestions?: import('./model/memory').MemorySuggestion[];
  memoryPolicies?: import('./model/memory').MemoryPolicy[];
  projects: Project[];
  tickets: Ticket[];
  ticketRelations?: TicketRelation[];
  ticketConnections?: TicketConnection[];
  ticketImportBindings?: TicketImportBinding[];
  githubConnections?: import('./model/work').GithubConnection[];
  pullRequests?: import('./model/work').PullRequestLink[];
  /** Secret names per project, without values. */
  projectSecrets?: import('./model/work').ProjectSecret[];
  productionSources?: import('./model/work').ProductionSource[];
  productionErrorLinks?: import('./model/work').ProductionErrorLink[];
  /** Mentions waiting on the signed-in person. */
  mentions?: import('./model/work').Mention[];
  /** Other people looking at tickets and wiki pages right now. */
  presence?: import('./model/work').Presence[];
  sprints?: import('./model/work').Sprint[];
  ticketImportMemberships?: TicketImportMembership[];
  ticketThreads?: TicketThread[];
  ticketReplies?: TicketReply[];
  /** People who can be assigned in the open ticket's project; only in its detail snapshot. */
  projectMembers?: { projectId: string; userId: string; displayName: string }[];
  /** Present only in one ticket's detail snapshot. */
  ticketActivity?: import('./model/work').TicketActivityEntry[];
  ticketStatusChanges?: TicketStatusChange[];
  environments: Environment[];
  environmentAccessBindings?: EnvironmentAccessBinding[];
  runnerEnrollments?: RunnerEnrollment[];
  channelGrants?: ChannelGrant[];
  capacityRequests?: CapacityRequest[];
  capacityStatuses?: CapacityStatus[];
  runtimeDefinitions?: import('./model/execution').RuntimeDefinition[];
  boards: Board[];
  boardTemplates: BoardTemplate[];
  runnerPools: RunnerPool[];
  scheduler: { maxConcurrent: number };
  workflowDrafts?: Record<string, { workflow: WorkflowDefinition; revision: number }>;
  workflowActivities?: WorkflowActivityDescriptor[];
  workflowActivitiesUnavailableTotal?: number;
  workflowActivitiesTruncated?: boolean;
  workflowEventDescriptors?: {
    id: string;
    revision: number;
    label: string;
    tenantScope: 'organization' | 'project' | 'resource';
    payload: {
      path: string;
      type: 'string' | 'number' | 'boolean' | 'enum';
      values?: string[];
      required?: boolean;
    }[];
    correlationPaths: string[];
    aliases: string[];
    manual?: boolean;
  }[];
  workflowSchedules?: {
    items: {
      id: string;
      name: string;
      organizationId: string;
      projectId: string;
      workflowId: string;
      workflowVersion: number;
      schedule: Record<string, unknown>;
      missedFirePolicy: 'skip' | 'coalesce_once' | { catchUp: { maxFirings: number } };
      enabled: boolean;
      revision: number;
      nextFireAt: string;
    }[];
    total: number;
    truncated: boolean;
  };
  workflowWebhookBindings?: {
    items: {
      id: string;
      name: string;
      descriptorId: string;
      descriptorRevision: number;
      organizationId: string;
      projectId: string;
      servicePrincipalId: string;
      eventIdPath: string;
      fieldMap: { targetPath: string; sourcePath: string }[];
      enabled: boolean;
      revision: number;
      updatedAt: string;
    }[];
    total: number;
    truncated: boolean;
  };
  workflowEventDecisions?: {
    items: {
      key: string;
      status: string;
      projectId: string;
      organizationId: string;
      subscriptionId: string;
      subscriptionRevision: number;
      ruleId?: string;
      ruleRevision?: number;
      workflowId: string;
      workflowVersion: number;
      runId: string;
      ticketId?: number;
      sourceEventId?: string;
      runInputDigest?: string;
      at: string;
      message?: string;
    }[];
    total: number;
    truncated: boolean;
  };
  workflowEventRejections?: {
    items: {
      key: string;
      reason: 'causation_limit';
      source: { id: string; eventId: string };
      descriptor: { id: string; revision: number };
      projectId: string;
      receivedAt: string;
    }[];
    total: number;
    truncated: boolean;
  };
  workflowRuns?: import('./model/workflows').WorkflowRun[];
  workflowRunsTotal?: number;
  workflowRunsTruncated?: boolean;
  workflowCompositionPolicies?: import('./model/workflows').WorkflowCompositionPolicySnapshot;
  automationCapabilities?: AutomationCapabilities;
  automations?: AutomationRule[];
  defaultWorkflowIds?: { organizations: Record<string, string>; projects: Record<string, string> };
  defaultWorkflowId?: string;
  modelChecks: Record<string, ModelCheck>;
  sessions: Session[];
  /** False when an overview intentionally omits session details. */
  sessionDetailsIncluded?: boolean;
  /** `name` is the provider's display name; `id` is what requests send. */
  models: { id: string; name?: string }[];
  runners: Runner[];
  workflows: WorkflowDefinition[];
  workflowEffects?: WorkflowEffect[];
  automationFailures?: AutomationDecisionFailure[];
  automationDecisions?: AutomationDecision[];
  instructions: Instruction[];
  auth: {
    source: string;
    connected: boolean;
    device: { state: string; userCode?: string; verificationUri?: string; message?: string };
  };
  adapters: { id: string; kind: string; available: boolean; capabilities: string[] }[];
};
export type RuntimeState = RuntimeSnapshot;
