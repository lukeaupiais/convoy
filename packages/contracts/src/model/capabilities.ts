export type ProfileRef = { id: string; version: number };

export type CapabilityTool = {
  id: string;
  name: string;
  description: string;
  group: string;
  approval: string;
  executor: string;
  inputSchema: unknown;
  available?: boolean;
  reason?: string;
};

export type SkillRevision = {
  sourceId?: string;
  snapshotId?: string;
  runnerId?: string;
  workspaceId?: string;
  organizationId?: string;
  name: string;
  description: string;
  version: number;
  hash: string;
  source: string;
  resources: string[];
  warnings: string[];
};

/** The places in Convoy a plugin adds to: agents and chats, ticket and run panels, and Code. */
export type PluginPlace = 'agents' | 'ticket' | 'run' | 'code';

/** What one plugin adds to an open folder in Code. */
export type CodePlugin = NonNullable<PluginContents['code']> & { pluginId: string; name: string };

/** Where a plugin was installed from: a git repository or a folder on the runner. */
export type PluginSource =
  | { kind: 'git'; url: string; ref?: string; subdirectory?: string }
  | { kind: 'path'; path: string; subdirectory?: string };

/** What a Claude, Codex or Convoy plugin package contains, by name. */
export type PluginContents = {
  name: string;
  format: 'portable' | 'claude' | 'codex';
  version?: string;
  description?: string;
  displayName?: string;
  skills: string[];
  commands: string[];
  agents: string[];
  mcpServers: string[];
  /** Hook events it listens to, such as PreToolUse. */
  hooks: string[];
  /** What it adds to Code: views it serves, palette commands, language servers. */
  code?: {
    views: { id: string; title: string }[];
    commands: { id: string; title: string }[];
    /** Each server's languages by file extension, as `{ '.py': 'python' }`. */
    languageServers: { name: string; extensionToLanguage: Record<string, string> }[];
  };
  /** Parts Convoy doesn't run yet, such as themes. */
  skipped: string[];
  settings: string[];
  hasExecutables: boolean;
  diagnostics: { level: 'error' | 'warning'; message: string }[];
};

/** A plugin installed on one runner, pinned to the exact files it was installed with. */
export type InstalledPlugin = PluginContents & {
  id: string;
  organizationId: string;
  runnerId: string;
  source: PluginSource;
  digest: string;
  path: string;
  enabled: boolean;
  /** `contained` runs its commands in a sandbox; `host` (or unset) gives them the runner's access. */
  sandbox?: 'contained' | 'host';
  /** Places a person turned off; every other place the plugin adds to is on. */
  places?: Partial<Record<PluginPlace, false>>;
  installedAt: string;
  installedBy: string;
  skillRootIds?: string[];
  /** Tools each MCP server listed at install, or why it couldn't. */
  mcpTools?: Record<string, { tools?: PluginMcpTool[]; error?: string }>;
  /** Convoy-only panels: a ticket panel drawn by one of its tools' widgets. */
  surfaces?: Partial<Record<'ticket' | 'run', { server: string; tool: string; title: string }>>;
  /** Remote MCP servers each person signs in to themselves. */
  remoteServers?: Record<string, { url: string; scopes?: string[] }>;
};

export type PluginSignIn = {
  connected: boolean;
  connectedAt?: string;
  clientConfigured: boolean;
  /** Connect uses Convoy's shared sign-in relay, so the workspace needs no sign-in app. */
  sharedSignIn?: boolean;
};

export type PluginMcpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; [key: string]: unknown };
};

export type CapabilityProfile = ProfileRef & {
  skillSelections?: SkillSelection[];
  knowledge?: import('./knowledge').KnowledgeSelection;
  loadWorkspaceAgentsMd?: boolean;
  name: string;
  hash: string;
  tools: { id: string; hash: string }[];
  skills: { name: string; version: number; hash: string }[];
};

export type CapabilityState = {
  skillCatalogue?: SkillCatalogue;
  skillSnapshots?: Omit<SkillSnapshot, 'files' | 'body'>[];
  tools: CapabilityTool[];
  skills: SkillRevision[];
  plugins?: InstalledPlugin[];
  pluginCatalogs?: PluginCatalog[];
  pluginPolicy?: { onlyCatalogs: boolean };
  profiles: CapabilityProfile[];
  projectProfiles: Record<string, ProfileRef | null>;
  disabledTools: string[];
};

export type EffectiveCapabilities = {
  profile: CapabilityProfile | null;
  tools: CapabilityTool[];
  skills: (SkillRevision & { active: boolean })[];
};

export type SkillScope = 'personal' | 'project' | 'organization';
export type SkillFile = { path: string; encoding: 'utf8' | 'base64'; content: string };
export type SkillSelection =
  | { mode: 'source-current'; sourceId: string }
  | { mode: 'snapshot-pinned'; snapshotId: string; digest: string };
export type SkillRoot = {
  id: string;
  revision: number;
  organizationId: string;
  scope: SkillScope;
  ownerUserId?: string;
  projectId?: string;
  repositoryId?: string;
  runnerId: string;
  executionIdentity: string;
  path: string;
  approvedCanonicalPath?: string;
  approvedRepositoryPath?: string;
  relevancePath?: string;
  provenance: 'user' | 'project' | 'managed' | 'plugin';
  readable: boolean;
  writable: boolean;
  manageable?: boolean;
  trusted: boolean;
  allowSymlinks: boolean;
  diagnostics?: {
    runnerId: string;
    workspaceId: string;
    state: string;
    message?: string;
    observedAt: string;
  }[];
};
export type SkillSourceInstance = {
  id: string;
  sourceId: string;
  runnerId: string;
  workspaceId: string;
  name?: string;
  description?: string;
  repositoryRevision?: string;
  path: string;
  digest?: string;
  state: 'current' | 'invalid' | 'missing' | 'disconnected' | 'unreadable' | 'unstable' | 'denied';
  diagnostic?: string;
  warnings?: string[];
  observedAt: string;
  generation: number;
};
export type SkillSource = {
  provisionedFrom?: { snapshotId: string; digest: string; sourceId: string; runnerId: string };
  id: string;
  rootId: string;
  organizationId: string;
  scope: SkillScope;
  ownerUserId?: string;
  projectId?: string;
  relativeDirectory: string;
  name: string;
  description: string;
  instances: SkillSourceInstance[];
};
export type SkillSnapshot = {
  id: string;
  sourceId: string;
  rootId: string;
  organizationId: string;
  scope: SkillScope;
  ownerUserId?: string;
  projectId?: string;
  digest: string;
  name: string;
  description: string;
  body: string;
  files: SkillFile[];
  warnings: string[];
  trusted: boolean;
  runnerId: string;
  workspaceId: string;
  instanceId: string;
  path: string;
  repositoryRevision?: string;
  capturedAt: string;
};
export type SkillCatalogue = { roots: SkillRoot[]; sources: SkillSource[] };

/** A plugin's MCP Apps page for one tool result, with what it needs to start. */
export type PluginWidget = {
  html: string;
  csp: {
    connectDomains?: string[];
    resourceDomains?: string[];
    frameDomains?: string[];
    baseUriDomains?: string[];
  };
  permissions: {
    camera?: object;
    microphone?: object;
    geolocation?: object;
    clipboardWrite?: object;
  };
  prefersBorder?: boolean;
  plugin: string;
  tool: PluginMcpTool;
  arguments: Record<string, unknown>;
  result: unknown;
  isError: boolean;
};

/** A marketplace an organization browses for plugins (Claude Code or Codex format). */
export type PluginCatalog = {
  id: string;
  organizationId: string;
  runnerId: string;
  source: PluginSource;
  name: string;
  displayName?: string;
  refreshedAt: string;
  plugins: Array<{
    name: string;
    displayName?: string;
    description?: string;
    version?: string;
    category?: string;
    source?: PluginSource;
    unavailable?: string;
  }>;
};
