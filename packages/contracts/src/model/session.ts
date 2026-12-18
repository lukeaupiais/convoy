import type { CapabilityProfile, EffectiveCapabilities } from './capabilities';
import type { ContextFile } from './files';
import type { Placement } from './work';
import type { ExecutionProfileId, ResolvedExecutionGrant } from './execution';
import type { FormField, WorkflowDefinition } from './workflows';

/**
 * Word, slides and sheet are kept as Markdown or CSV and download as .docx, .pptx and .xlsx.
 * Images are PNGs the agent drew with an image model.
 */
/** An agent's request_input: a form a person answers while the run waits (docs/request-input-spec.md). */
export type InputRequest = {
  id: string;
  /** The agent's message. */
  question: string;
  fields: FormField[];
  /** The buttons; the last is the primary one. */
  outcomes: Array<{ id: string; label: string }>;
  show?: 'browser';
};
export type ArtifactKind = 'markdown' | 'html' | 'code' | 'word' | 'slides' | 'sheet' | 'image';
export type { ContextFile } from './files';
/** A file, ticket or wiki page picked with @ in the chat composer. */
export type ChatMention = {
  kind: 'file' | 'ticket' | 'wiki';
  /** A workspace path, a ticket number, or a wiki page id. */
  id: string;
  label: string;
  /** The wiki page's published version. */
  version?: number;
};
export type WorkflowSubmissionArtifact = Pick<
  ContextFile,
  'id' | 'name' | 'mime' | 'size' | 'hash' | 'at'
> & { path: string };
export type WorkflowSubmission = {
  nodeId?: string;
  instance?: string;
  step: string;
  summary: string;
  investigation?: {
    questions: {
      question: string;
      material: boolean;
      internallyAnswerable: boolean;
      status: 'resolved' | 'unresolved';
      resolution: string;
      nextAction: string;
      evidence?: { references: number[]; establishes: string; unverified: string };
    }[];
  };
  verification?: {
    id: string;
    generation: number;
    state: string;
    sourceCommit: string;
    sourceDigest?: string;
    availability?: 'ready' | 'unavailable';
    setupError?: string;
    bundle: string;
    definitionDigest: string;
    fixtureDigest: string;
    receipts: {
      commandId: string;
      command: string;
      code: number | null;
      reason?: string;
      output?: string;
      outputDigest?: string;
      outputTruncated?: boolean;
    }[];
  };
  details?: Record<string, string>;
  references?: { path: string; startLine: number; endLine: number; sha256: string; text: string }[];
  revision?: number;
  primaryArtifactId?: string;
  /** String paths are retained only for snapshots created before artifact capture. */
  artifacts: (WorkflowSubmissionArtifact | string)[];
};
export type InstructionScope =
  'organization' | 'user' | 'project' | 'skill' | 'environment' | 'task';
export type Instruction = {
  id: string;
  scope: InstructionScope;
  target: string;
  name: string;
  content: string;
  version: number;
  hash: string;
  source?: string;
};
export type ContextEpoch = {
  id: string;
  createdAt: string;
  baselineHash: string;
  baseline: string;
  instructions: {
    id: string;
    scope: string;
    target: string;
    name: string;
    version: number;
    hash: string;
  }[];
};
export type SessionEvent = {
  seq: number;
  callId?: string;
  args?: Record<string, unknown>;
  isError?: boolean;
  /** Set on a tool result from a plugin's MCP server; `widget` is its MCP Apps page. */
  extension?: {
    adapter: string;
    pluginId?: string;
    server?: string;
    tool?: string;
    widget?: string;
  };
  approval?: { id: string; callId?: string; tool: string; args: Record<string, unknown> };
  approvalId?: string;
  allow?: boolean;
  question?: { id: string; question: string };
  attachments?: ContextFile[];
  ticketId?: number;
  conversationId?: string;
  sessionId?: string;
  title?: string;
  type: string;
  text?: string;
  message?: string;
  output?: unknown;
  tool?: string;
  model?: string;
  at: string;
  agentSessionId?: string;
  summary?: string;
  name?: string;
  profileId?: string;
  policyDigest?: string;
  category?: string;
  reason?: string;
  /** `access_changed`: the chat's settings after the change, the site allowed and for how long. */
  access?: import('./execution').AgentAccess;
  site?: string;
  scope?: 'once' | 'chat' | 'project' | 'restored';
  /** `artifact_saved`: which artifact and version the agent saved. */
  artifactId?: string;
  version?: number;
  kind?: ArtifactKind;
  /** `memory_used` / `memory_changed` / `memory_suggested`: the memory document and what happened to it. */
  documentId?: string;
  scopeLabel?: string;
  op?: 'create' | 'edit' | 'delete';
  suggestionId?: string;
  revision?: number;
  projectId?: string;
  /** `helper_started` / `helper_finished`: the helper's own chat session. */
  helperSessionId?: string;
};
/** A helper agent a chat's agent started in the background. */
export type ChatHelper = {
  sessionId: string;
  conversationId: string;
  title: string;
  status: 'working' | 'queued' | 'needs_you' | 'done' | 'stopped' | 'failed';
  startedAt: string;
  finishedAt?: string;
  /** What it is doing now, while it works. */
  lastTool?: string;
  lastArgs?: string;
};
export type Session = {
  workingDirectory?: string;
  contextUsage?: {
    model: string;
    agentSessionId: string;
    checkpointThrough: number;
    inputTokens: number;
    contextWindow?: number;
    compactAtTokens?: number;
    observedAt: string;
  };
  modelUsage?: {
    requests: number;
    inputTokens?: number;
    outputTokens?: number;
    cachedInputTokens?: number;
    cacheWriteTokens?: number;
  };
  commands?: {
    commandId: string;
    callId?: string;
    agentSessionId?: string;
    command: string;
    lifetime?: 'turn' | 'session';
    state: string;
    output: string;
    startedAt: number;
    endedAt?: number;
    reason?: string;
    error?: string;
    code?: number | null;
    signal?: string | null;
    truncated?: boolean;
    retainedBytes?: number;
    cursor?: number;
  }[];
  terminals?: {
    terminalId: string;
    command?: string;
    state: string;
    startedAt: number;
    endedAt?: number;
    reason?: string;
    code?: number | null;
    signal?: string | null;
    attached?: number;
    retainedBytes?: number;
  }[];
  streamVersion?: number;
  control?: { busy: boolean; stopping: boolean; canMessage: boolean };
  pendingMessages?: {
    id: string;
    text: string;
    held: boolean;
    reason?: string;
    attachments?: ContextFile[];
  }[];
  interruption?: {
    at: string;
    reason: string;
    needsReview: boolean;
    tool?: string;
    lastCompletedTool?: string;
  };
  verificationRuntime?: Pick<
    NonNullable<WorkflowSubmission['verification']>,
    'id' | 'generation' | 'state' | 'sourceCommit' | 'availability' | 'setupError'
  >;
  verificationResetRequested?: boolean;
  workspaceGuidance?: {
    id?: string;
    status: 'disabled' | 'pending' | 'loaded' | 'missing' | 'error';
    hash?: string;
    contentId?: string;
    error?: string;
    path?: string;
    at?: string;
    workspace?: string;
    source?: { kind: string; repository?: string; sourceHash?: string };
  };
  capabilityProfile?: CapabilityProfile | null;
  effectiveCapabilities?: EffectiveCapabilities;
  id: string;
  projectId?: string;
  conversationId?: string;
  activeTicketId?: number | null;
  workingContext?: string;
  title: string;
  status: string;
  model: string;
  partial: string;
  updatedAt: string;
  lease: null | { id: string; client: string; label: string; expiresAt: number };
  events: SessionEvent[];
  pending: null | {
    id: string;
    callId?: string;
    tool: string;
    args: unknown;
    rule?: ApprovalRule;
    /** Present when the agent asks for more access. */
    access?: {
      reason: string;
      current: import('./execution').AgentAccess;
      wanted: import('./execution').AgentAccess;
      site?: string;
      /** Whether the project's limit lets you allow all sites instead. */
      allSites: boolean;
    };
  };
  pendingQuestion?: InputRequest | null;
  workspace: null | { path: string; branch: string };
  runnerId?: string;
  placement?: Placement;
  executionProfile?: ExecutionProfileId | 'inherit';
  /** Sites this chat may reach beyond the project's approved sites. */
  approvedSites?: string[];
  /** Set on a helper's own chat: the chat session that started it. */
  helperOf?: string;
  /** Helpers this chat's agent started. */
  helpers?: ChatHelper[];
  /** The page in the browser the agent drives; `frame` counts its screenshots. */
  browser?: { url: string; title: string; frame: number; control?: 'agent' | 'you' };
  /** Documents, pages, code and Office files the agent made in this chat; each version's file is read from /api/context. */
  artifacts?: Array<{
    id: string;
    title: string;
    kind: ArtifactKind;
    language?: string;
    /** Images: what the agent asked for, the model that drew it and its size, such as 1024x1024. */
    prompt?: string;
    model?: string;
    size?: string;
    versions: Array<{ version: number; fileId: string; size: number; at: string }>;
  }>;
  /** Plugins whose tools are turned off in this chat. */
  pluginsOff?: string[];
  /** Effort the chat asks of models that offer it. */
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** Plan mode: the agent researches and proposes a plan, changing nothing. */
  planMode?: boolean;
  /** Your messages (by event seq) that have the workspace's files saved from just before them. */
  checkpoints?: Record<string, string>;
  /** A suggested next message for the reply with this event seq. */
  suggestion?: { seq: number; text: string };
  executionGrant?: ResolvedExecutionGrant;
  workspaceRequest?: string;
  workflow: WorkflowDefinition | null;
  workflowRunId?: string;
  pastRuns?: Record<string, unknown>[];
  pastRunsTotal?: number;
  pastRunsTruncated?: boolean;
  step: number;
  boardPhase?: string;
  queueReason?: string;
  /** Set when a person must change a runner's setup before the queued work can start. */
  queueSetup?: { runnerId: string; runnerName?: string };
  assignment?: {
    token: string;
    runnerId: string;
    environmentId: string;
    state: string;
    message?: string;
    policyDigest?: string;
  };
  flow?: {
    id: string;
    status: string;
    instance: string;
    revision: number;
    nodeId?: string | null;
    lastSubmission?: WorkflowSubmission;
    decisionSubmissionRef?: { nodeId: string; instance: string; revision: number };
    approvedSubmission?: {
      reviewNodeId: string;
      reviewInstance: string;
      sourceSubmissionRef?: { nodeId: string; instance: string; revision: number };
      submission: WorkflowSubmission;
    };
    actionResult?: {
      awaitingDelivery?: boolean;
      replyRequestId?: string;
      deliveryStatus?: string;
      message?: string;
      [key: string]: unknown;
    };
    history?: {
      nodeId: string;
      instance?: string;
      outcome: string;
      at?: string;
      to?: string | null;
      submission?: WorkflowSubmission;
      decisionSubmissionRef?: { nodeId: string; instance: string; revision: number };
      sourceEvidence?: {
        sourceNodeId: string;
        sourceInstance: string;
        artifact?: { path: string; hash: string };
        digest?: string;
        details?: Record<string, string>;
        references?: { path: string; startLine: number; endLine: number; sha256: string }[];
      };
    }[];
  };
  agentSessions?: { id: string; name: string; messageCount: number }[];
  currentAgentSessionId?: string;
  instructions: Instruction[];
  contextEpoch?: ContextEpoch;
  contextEpochs?: ContextEpoch[];
  provenance?: {
    systemPrompt: string;
    modelSettings?: { reasoningEffort?: 'low' | 'medium' | 'high' };
    hash: string;
    contextEpoch?: Pick<ContextEpoch, 'id' | 'baselineHash' | 'createdAt'>;
    contextUpdates?: { kind: string; hash: string }[];
  };
  review?: { status: string; diff: string; truncated: boolean; digest?: string };
  /** Proof of work: each ask of the ticket and the evidence Convoy recorded for it. */
  proof?: Proof;
  checks: { command: string; code: number; output: string; at: string; concurrent?: boolean }[];
};

export type ApprovalRule = {
  id: string;
  tool: string;
  label: string;
  scope: { kind: 'workspace' | 'project' | 'conversation'; value: string; runnerId?: string };
  resource: { kind: 'path' | 'command' | 'tool'; value: string };
  createdAt: string;
  createdBy: string;
};

export type ProofEvidence =
  | { kind: 'screen'; caption: string; fileId: string; url?: string }
  | { kind: 'command'; command: string; code: number; output: string; at: string }
  | { kind: 'table'; command: string; columns: string[]; rows: { cells: string[]; ok: boolean }[] };

export type ProofAsk = {
  text: string;
  status: 'proven' | 'not_proven' | 'failed';
  evidence: ProofEvidence[];
  lines?: { path: string; from: number; to: number };
  note?: string;
  /** The change's diff digest when this was recorded; a different one means it was edited since. */
  digest?: string;
  at?: string;
  checkedBy?: { userId: string; at: string };
  /** A later step's tries at breaking this ask, newest last. */
  challenges?: ProofChallenge[];
};

/** One try at breaking a proven ask: what was tried, whether the ask held, and what Convoy saw. */
export type ProofChallenge = {
  held: boolean;
  tried: string;
  evidence: ProofEvidence[];
  /** The model that did the trying. */
  model?: string;
  digest?: string;
  at: string;
};

export type Proof = {
  /** Where the asks came from: the ticket, the plan's brief, or the agent when neither lists asks. */
  source: 'ticket' | 'brief' | 'agent';
  asks: ProofAsk[];
  files: { path: string; attention: 'read_closely' | 'skim' | 'glance'; reason: string }[];
  /** Convoy's rerun of the proof's commands in a clean copy of the change. */
  rerun?: ProofRerun;
};

/** One command run in the clean copy: its exit code and the end of its output. */
export type ProofRerunResult = { command: string; code: number; output: string };

export type ProofRerun = {
  at: string;
  /** The change it ran against; a different review digest means the change moved on since. */
  digest?: string;
  /** Why the clean copy couldn't be made, when it couldn't. */
  error?: string;
  install?: ProofRerunResult;
  commands: ProofRerunResult[];
};
