const sessionTarget = ['sessionId', 'taskId'];
const contract = (required = [], optional = []) => ({
  required,
  // Session references are envelope correlation metadata. Commands that need a
  // session still validate it in their owning module; global commands may ignore it.
  allowed: ['action', 'client', ...sessionTarget, ...required, ...optional],
});
const session = (required = [], optional = []) => contract(required, optional);

/**
 * The executable half of packages/contracts/src/commands.ts. Domain modules
 * still validate values and invariants; this seam rejects unknown actions,
 * missing top-level fields, invalid primitive shapes, and accidental payload
 * drift before orchestration begins.
 */
export const runtimeCommandContracts = {
  registerSkillRoot: contract(['scope', 'runnerId', 'path', 'executionIdentity', 'writable'], ['projectId', 'repositoryId', 'relevancePath', 'allowSymlinks', 'provenance', 'trusted']),
  unregisterSkillRoot: contract(['rootId', 'expectedRevision']),
  updateSkillRoot: contract(['rootId','expectedRevision'],['readable','writable','trusted']),
  catalogueSkills: contract([], ['scope', 'runnerId', 'workspaceId', 'projectId', 'workingDirectory']),
  refreshSkills: contract([], ['scope', 'runnerId', 'workspaceId', 'projectId', 'workingDirectory']),
  readSkillSource: contract(['sourceId'], ['runnerId', 'workspaceId']),
  saveSkillSource: contract(['sourceId', 'expectedDigest', 'files'], ['runnerId', 'workspaceId', 'requestId', 'trusted']),
  createSkillSource: contract(['rootId', 'relativeDirectory', 'files', 'trusted'], ['requestId']),
  captureSkillSelections: contract(['selections'], ['runnerId', 'workspaceId', 'workingDirectory']),
  provisionSkillSnapshot: contract(['snapshotId', 'targetRootId', 'relativeDirectory', 'trusted', 'requestId']),
  saveStoredSkillToFolder: contract(['name', 'version', 'rootId', 'relativeDirectory', 'trusted'], ['requestId']),
  inspectSkillMutation: contract([], ['sourceId', 'rootId', 'relativeDirectory', 'runnerId', 'workspaceId']),
  reconcileSkillMutation: contract(['requestId', 'expectedDigest'], ['sourceId', 'rootId', 'relativeDirectory', 'runnerId', 'workspaceId']),
  createProjectDataset: contract(['projectId', 'dataset', 'schema']),
  listProjectDatasets: contract(['projectId']),
  getDatasetRecord: contract(['projectId', 'dataset', 'key']),
  listDatasetRecords: contract(['projectId', 'dataset'], ['afterKey', 'dueBefore', 'limit']),
  putDatasetRecord: contract(['projectId', 'dataset', 'key', 'value', 'expectedRevision'], ['nextCheckAt', 'requestId']),
  updateKnowledgeCollection: contract(['collectionId', 'expectedRevision', 'name', 'description', 'startPageIds', 'pageOrder']),
  createKnowledgeCollection: contract(['projectId', 'name']),
  setKnowledgeCollectionState: contract(['collectionId', 'expectedRevision', 'state']),
  saveKnowledgeDraft: contract(['expectedRevision', 'title', 'body'], ['projectId', 'collectionId', 'parentId', 'pageId', 'aliases', 'language', 'applicability']),
  publishKnowledgePage: contract(['pageId', 'expectedRevision']),
  setKnowledgePageState: contract(['pageId', 'expectedRevision', 'state']),
  moveKnowledgePage: contract(['pageId', 'expectedRevision'], ['parentId', 'collectionId']),
  listKnowledgePages: contract(['projectId'], ['collectionId', 'offset', 'limit', 'draft']),
  readKnowledgePage: contract(['pageId'], ['projectId', 'version', 'draft', 'offset', 'limit', 'anchor']),
  searchKnowledge: contract(['projectId', 'query'], ['collectionId', 'limit']),

  publishRuntimeDefinition: contract(['projectId', 'definition', 'baseVersion'], ['organizationId']),
  querySecurityAudit: contract(
    ['organizationId'],
    ['cursor', 'limit', 'eventAction', 'outcome', 'projectId'],
  ),
  exportSecurityAudit: contract(
    ['organizationId'],
    ['cursor', 'limit', 'eventAction', 'outcome', 'projectId', 'format'],
  ),
  advance: session(),
  answerQuestion: session(['questionId', 'answer']),
  refreshWorkspaceGuidance: session(['captureId']),
  approveGate: session(['instance'], ['activityReservationId', 'activityReservationDigest']),
  attachContext: session([], ['path', 'name', 'mime', 'data']),
  attachTicketFile: contract(['taskId', 'revision', 'name', 'mime', 'data']),
  cancelWorkflow: session(),
  claim: session([], ['label']),
  selectActiveContext: contract(['context']),
  createOrganization: contract(['slug', 'displayName', 'kind']),
  createTeam: contract(['organizationId', 'slug', 'displayName']),
  createMembership: contract(['organizationId', 'principal', 'scope', 'roles']),
  updateMembership: contract(['organizationId', 'membershipId'], ['roles', 'state']),
  createInvitation: contract(['organizationId', 'scope', 'roles', 'ttlMs'], ['email', 'domain']),
  acceptInvitation: contract(['token']),
  beginOrganizationDomainVerification: contract(['organizationId', 'domain'], ['ttlMs']),
  completeOrganizationDomainVerification: contract(['organizationId', 'domainVerificationId']),
  configureEnterpriseIdentityProvider: contract(
    [
      'organizationId',
      'protocol',
      'issuer',
      'displayName',
      'verifiedDomains',
      'jit',
      'scimEnabled',
    ],
    ['requiredAuthenticationStrength', 'requireMfa'],
  ),
  saveIdentityProviderGroupMapping: contract([
    'organizationId',
    'identityProviderId',
    'externalGroupId',
    'scope',
    'roles',
  ]),
  provisionExternalIdentity: contract(['organizationId', 'identityProviderId', 'request']),
  deprovisionExternalIdentity: contract(['organizationId', 'identityProviderId', 'request']),
  createWorkloadIdentity: contract(['organizationId', 'displayName']),
  revokeWorkloadIdentity: contract(['organizationId', 'workloadIdentityId', 'expectedRevision']),
  createServicePrincipal: contract(['organizationId', 'displayName'], ['ttlMs']),
  rotateServicePrincipalCredential: contract(
    ['organizationId', 'servicePrincipalId', 'expectedRevision'],
    ['ttlMs'],
  ),
  revokeServicePrincipal: contract(['organizationId', 'servicePrincipalId', 'expectedRevision']),
  createProviderConnection: contract(
    ['organizationId', 'providerId', 'displayName', 'owner'],
    ['endpoint', 'governance', 'credentialRef', 'credentialValue'],
  ),
  probeProviderConnection: contract(['organizationId', 'connectionId', 'expectedRevision']),
  rotateProviderCredential: contract([
    'organizationId',
    'connectionId',
    'expectedRevision',
    'credentialValue',
  ]),
  revokeProviderCredential: contract(['organizationId', 'connectionId', 'expectedRevision']),
  createModelRoute: contract(
    ['organizationId', 'name', 'candidates'],
    ['purposes', 'selectors', 'policy'],
  ),
  revokeProviderConnection: contract(
    ['organizationId', 'connectionId', 'expectedRevision'],
    ['reason'],
  ),
  saveEnvironmentAccessBinding: contract(
    ['organizationId', 'subject', 'resource', 'role'],
    ['id', 'revision', 'constraints'],
  ),
  issueRunnerEnrollment: contract(
    ['organizationId', 'environmentId'],
    ['poolIds', 'projectIds', 'authorityCeiling', 'expectedPlatform', 'expiresInSeconds'],
  ),
  redeemRunnerEnrollment: contract(
    ['token', 'organizationId', 'environmentId', 'name', 'repository', 'attestation'],
    ['accessMode'],
  ),
  revokeRunnerEnrollment: contract(['id', 'organizationId', 'revision']),
  rotateRunnerIdentity: contract(['runnerId', 'organizationId', 'revision']),
  revokeRunnerIdentity: contract(['runnerId', 'organizationId', 'revision']),
  configure: session([], ['runnerId', 'workflow', 'workingDirectory']),
  connectRemote: contract(['host', 'repository', 'projectIds']),
  continueWorkflow: session(['instance']),
  createBoardFromTemplate: contract(['templateId', 'name', 'projectIds']),
  createConversation: contract(['requestId'], ['title', 'projectId', 'placement']),
  updateChat: contract(['conversationId'], ['title', 'pinned', 'archived']),
  deleteChat: contract(['conversationId']),
  createTicket: contract(
    ['requestId', 'projectId', 'title'],
    [
      'description',
      'status',
      'label',
      'agent',
      'priority',
      'customFields',
      'boardId',
      'destination',
      'workType',
      'parentId',
    ],
  ),
  createRelatedTicket: contract(
    ['requestId', 'sourceTicketId', 'sourceRevision', 'title'],
    ['description', 'boardId', 'status', 'kind'],
  ),
  linkTickets: contract(
    ['sourceTicketId', 'sourceRevision', 'targetTicketId', 'targetRevision'],
    ['kind'],
  ),
  unlinkTickets: contract(['relationId', 'sourceRevision']),
  addTicketComment: contract(['ticketId', 'body', 'requestId']),
  editTicketComment: contract(['entryId', 'body']),
  deleteTicketComment: contract(['entryId']),
  readTicketActivity: contract(['ticketId', 'beforeSequence']),
  dismissMention: contract(['id']),
  setPresence: contract([], ['ticketId', 'pageId', 'editing']),
  createConnectionCode: contract([]),
  disconnectConnectedApp: contract(['id'], ['organizationId']),
  setAiAppAccess: contract(['organizationId', 'access']),
  inspectPlugin: contract(['runnerId', 'source']),
  installPlugin: contract(['runnerId', 'source', 'trusted']),
  removePlugin: contract(['pluginId']),
  setPluginEnabled: contract(['pluginId', 'enabled']),
  saveProjectSecret: contract([], ['id', 'revision', 'projectId', 'name', 'value', 'environmentIds']),
  deleteProjectSecret: contract(['id']),
  saveSprint: contract([], ['id', 'projectId', 'name', 'goal', 'startDate', 'endDate']),
  saveWorkTypes: contract(['projectId', 'workTypes']),
  deleteSprint: contract(['id']),
  startSprint: contract(['id']),
  completeSprint: contract(['id'], ['moveTo']),
  saveTicketConnection: contract(
    ['organizationId', 'name', 'provider'],
    ['id', 'revision', 'enabled', 'teamId', 'listId', 'workspaceId', 'scope', 'repository', 'projectNumber', 'credentialEnv', 'manifest', 'capabilities'],
  ),
  deleteTicketConnection: contract(['id', 'revision']),
  probeTicketConnection: contract(['id']),
  saveSourceMapping: contract(['id', 'revision'], ['statusMap', 'statusTargets', 'statusMode', 'typeMap', 'levelMap']),
  browseTicketSource: contract(['organizationId', 'provider', 'credentialEnv'], ['parent']),
  saveGithubConnection: contract(
    ['organizationId', 'name', 'repositories', 'credentialEnv'],
    ['id', 'revision', 'enabled'],
  ),
  deleteGithubConnection: contract(['id', 'revision']),
  probeGithubConnection: contract(['id']),
  syncGithubConnection: contract(['id']),
  linkPullRequest: contract(['ticketId', 'connectionId', 'repository', 'number']),
  unlinkPullRequest: contract(['id']),
  pullRequestDiff: contract(['id']),
  reviewPullRequest: contract(['id', 'decision', 'headSha'], ['body']),
  setAutoMerge: contract(['id', 'on'], ['model']),
  saveProductionSource: contract(['projectId'], ['revision', 'errors', 'alerts', 'deploys']),
  deleteProductionSource: contract(['projectId', 'revision']),
  probeProductionSource: contract(['projectId']),
  productionErrors: contract(['projectId'], ['environment', 'period']),
  productionError: contract(['projectId', 'issueId']),
  createTicketFromError: contract(['projectId', 'issueId']),
  productionDeploys: contract(['projectId']),
  productionAlerts: contract(['projectId']),
  createTicketFromAlert: contract(['projectId', 'alertId']),
  previewExternalTickets: contract(['connectionId', 'projectId'], ['limit']),
  publishTicket: contract(['requestId', 'ticketId', 'revision', 'connectionId']),
  reconcileTicketPublish: contract(['ticketId', 'revision'], ['remoteId', 'confirmNotCreated']),
  syncExternalTicket: contract(['ticketId', 'revision', 'connectionId'], ['resolution']),
  importExternalTickets: contract(['connectionId', 'projectId'], ['limit']),
  saveTicketImportBinding: contract(
    ['connectionId', 'projectId', 'name', 'workType'],
    ['id', 'revision', 'enabled', 'pollIntervalMinutes'],
  ),
  syncTicketImportBinding: contract(['id'], ['limit']),
  syncExternalTicketThread: contract(['ticketId', 'connectionId']),
  postExternalTicketReply: contract(['requestId', 'ticketId', 'connectionId', 'body']),
  setExternalTicketStatus: contract(
    ['requestId', 'ticketId', 'connectionId', 'status'],
    ['evidenceReplyRequestId'],
  ),
  reconcileExternalTicketReply: contract(['requestId'], ['remoteId', 'confirmNotPosted']),
  decide: session(['approvalId'], ['allow', 'decision', 'breadth']),
  setChatAccess: session(['access']),
  closeBrowser: session(),
  setChatConnector: session(['extensionId', 'on']),
  setChatOptions: session([], ['effort', 'plan']),
  askAside: session(['question'], ['model']),
  suggestNext: session(),
  controlBrowser: session(['take']),
  browserInput: session(['kind'], ['x', 'y', 'text', 'key', 'dy']),
  deleteBoard: contract(['id', 'revision']),
  deleteBoardTemplate: contract(['id', 'revision']),
  diff: session(),
  discardMessage: session(['requestId']),
  ensure: contract(['taskId'], ['title', 'description']),
  exportSkill: contract(['name'], ['version', 'organizationId']),
  heartbeat: session(),
  importTickets: contract(['projectId', 'tickets']),
  linkTicket: session(['ticketId']),
  openTerminal: session([], ['command', 'cols', 'rows', 'timeoutMs']),
  openTicketConversation: contract(['ticketId', 'requestId']),
  openCode: contract(['projectId']),
  listFiles: session([], ['path', 'worktree']),
  readFile: session(['path'], ['worktree']),
  listWorktrees: session(),
  findFiles: session(['query']),
  searchFiles: session(['query'], ['regex', 'caseSensitive', 'glob']),
  writeFile: session(['path', 'content', 'baseHash']),
  changeFiles: session(['operation', 'path'], ['to']),
  commitCode: session(['message']),
  pushCode: session(),
  openLanguageServer: session(['language']),
  sendLanguageServer: session(['serverId', 'messages']),
  readLanguageServer: session(['serverId'], ['cursor', 'waitMs']),
  stopLanguageServer: session(['serverId']),
  findDatabases: session(),
  dataTables: session(),
  dataTable: session(['table'], ['filter', 'sort', 'offset']),
  dataStructure: session(['table']),
  runQuery: session(['sql']),
  setProjectDatabase: contract(['projectId', 'revision'], ['database']),
  openPreview: session(['port'], ['path']),
  saveDataQuery: contract(['projectId', 'name', 'sql'], ['id']),
  deleteDataQuery: contract(['projectId', 'id']),
  pauseWorkflow: session(),
  probeModel: contract(['model']),
  probeRunner: contract(['runnerId']),
  publishInstruction: contract(
    ['scope', 'name', 'content'],
    ['organizationId', 'target', 'projectId'],
  ),
  publishExtension: contract(['manifest', 'trusted'], ['organizationId', 'projectId']),
  publishProfile: contract(
    ['name', 'tools', 'skills'],
    ['organizationId', 'projectId', 'id', 'baseVersion', 'extensions', 'loadWorkspaceAgentsMd', 'knowledge', 'skillSelections'],
  ),
  publishSkill: contract(
    ['files', 'trusted'],
    ['organizationId', 'projectId', 'baseVersion', 'source'],
  ),
  saveOrganizationPolicy: contract(['organizationId', 'scope', 'rules', 'baseRevision']),
  removeApprovalRule: contract(['ruleId']),
  removeTicketFile: contract(['taskId', 'revision', 'attachmentId']),
  resetVerificationRuntime: session(['runtimeId', 'generation']),
  readCommandOutput: session(['commandId'], ['cursor']),
  readTerminalOutput: session(['terminalId'], ['cursor', 'raw']),
  writeTerminal: session(['terminalId', 'input']),
  resizeTerminal: session(['terminalId', 'cols', 'rows']),
  renewChannelGrant: session(['id', 'revision'], ['expiresInSeconds']),
  revokeChannelGrant: session(['id', 'revision']),
  reconcileAssignment: session(['token', 'confirmStopped']),
  reconcileWorkflowEffect: session(['instance', 'effectKey', 'resolution'], ['result']),
  registerRunner: contract(
    ['name', 'repository'],
    ['organizationId', 'environmentId', 'kind', 'host', 'projectIds', 'accessMode'],
  ),
  release: session(),
  releaseTicket: session(),
  rememberContext: session(['summary']),
  requestChanges: session(['instance', 'feedback']),
  requestExecution: session(['ticketId', 'mode'], ['brief', 'requestId']),
  resumeSession: session(['requestId'], ['acknowledge']),
  retryAutomationDecision: session(['triggerKey']),
  reviseSubmission: session(['instance', 'feedback']),
  runTicket: contract(
    ['requestId', 'ticketId', 'revision', 'workflowId', 'workflowVersion', 'model', 'mode'],
    ['sessionId', 'placement', 'profile'],
  ),
  saveBoard: contract(
    ['name', 'columns'],
    [
      'id',
      'description',
      'revision',
      'projectIds',
      'swimlanes',
      'filters',
      'cardFields',
      'creationPolicy',
      'creationWorkType',
      'destinationConnectionIds',
      'density',
    ],
  ),
  saveBoardTemplate: contract(
    ['name', 'columns'],
    [
      'id',
      'description',
      'revision',
      'swimlanes',
      'filters',
      'cardFields',
      'creationPolicy',
      'creationWorkType',
      'destinationConnectionIds',
      'density',
    ],
  ),
  saveEnvironment: contract(
    ['name', 'kind'],
    ['id', 'organizationId', 'revision', 'host', 'enabled', 'maxConcurrent', 'tags'],
  ),
  saveProject: contract(['name'], ['id', 'organizationId', 'teamId', 'revision', 'description', 'runtime']),
  saveRunnerPool: contract(['name', 'runnerIds'], ['id', 'organizationId', 'revision']),
  saveWorkflow: contract(
    ['workflow'],
    ['organizationId', 'teamId', 'projectId', 'baseVersion', 'makeDefault'],
  ),
  saveWorkflowDraft: contract(['workflow', 'revision'], ['organizationId', 'teamId', 'projectId']),
  saveAutomation: contract(['organizationId', 'rule', 'revision']),
  deleteAutomation: contract(['id', 'revision']),
  submitWorkflowEvent: contract(['descriptorId', 'idempotencyKey', 'payload'], ['descriptorRevision', 'projectId', 'resourceRef']),
  retryWorkflowEventDecision: contract(['decisionKey']),
  saveWorkflowSchedule: contract(['schedule', 'name', 'projectId', 'workflowId', 'workflowVersion', 'missedFirePolicy', 'enabled'], ['id', 'revision', 'runInput']),
  saveWorkflowWebhookBinding: contract(['name', 'descriptorId', 'descriptorRevision', 'projectId', 'servicePrincipalId', 'eventIdPath', 'fieldMap', 'enabled'], ['id', 'revision']),
  deleteWorkflowSchedule: contract(['id', 'revision']),
  revokeWorkflowWebhookBinding: contract(['id', 'revision']),
  sendMessage: session(['requestId', 'text', 'model'], ['mode', 'attachmentIds', 'mentions']),
  editMessage: session(['seq', 'requestId', 'text', 'model'], ['attachmentIds']),
  rewindChat: session(['seq']),
  setBoardPlacement: contract(['boardId', 'ticketId', 'revision', 'placement']),
  setCapabilityProfile: session(['profile']),
  setPlacement: contract(['revision', 'placement'], ['taskId', 'projectId']),
  setExecutionProfile: contract(['revision', 'profile'], ['taskId', 'projectId']),
  setAgentAccessLimit: contract(['projectId', 'revision', 'accessLimit']),
  addApprovedSite: contract(['projectId', 'revision', 'site']),
  removeApprovedSite: contract(['projectId', 'revision', 'site']),
  addProjectMemory: contract(['projectId', 'text']),
  removeProjectMemory: contract(['projectId', 'id']),
  saveScheduledTask: contract(['projectId', 'task'], ['revision']),
  deleteScheduledTask: contract(['projectId', 'id']),
  runScheduledTask: contract(['projectId', 'id']),
  setProjectProfile: contract(['projectId', 'profile'], ['expected']),
  setScheduler: contract(['maxConcurrent'], ['organizationId']),
  setWorkflowCompositionPolicy: contract(['organizationId', 'baseRevision', 'limits'], ['projectId']),
  setToolEnabled: contract(['id', 'enabled'], ['organizationId', 'projectId']),
  start: session(['requestId', 'text', 'model']),
  startWorkflow: session(),
  startWorkflowRun: contract(['projectId', 'workflowId', 'workflowVersion'], ['activeTicketId', 'runInput']),
  getWorkflowRun: contract(['workflowRunId'], ['compositionOffset']),
  getWorkflowRunResult: contract(['workflowRunId']),
  reconcileWorkflowRun: contract(['workflowRunId', 'instance', 'effectKey', 'resolution'], ['result']),
  claimWorkflowRun: contract(['workflowRunId'], ['label']),
  releaseWorkflowRun: contract(['workflowRunId']),
  prepareWorkflowActivity: contract(['workflowRunId', 'gateInstance', 'targetNodeId']),
  submitWorkflowHumanResponse: contract(['workflowRunId', 'instance', 'values']),
  prepareWorkflowHumanReview: contract(['workflowRunId', 'instance', 'responseId', 'outcomeId'], ['targetNodeId']),
  captureWorkflowEvidence: contract(['workflowRunId', 'instance', 'producer', 'name', 'mime', 'data'], ['nodeId', 'attemptInstance']),
  captureWorkflowActivityReceipt: contract(['workflowRunId', 'nodeId', 'attemptInstance']),
  readWorkflowEvidence: contract(['workflowRunId', 'evidenceId']),
  decideWorkflowRun: contract(['workflowRunId', 'instance'], ['decision', 'outcomeId', 'responseId', 'reviewedMaterialDigest', 'feedback', 'activityReservationId', 'activityReservationDigest']),
  continueWorkflowRun: contract(['workflowRunId', 'instance']),
  cancelWorkflowRun: contract(['workflowRunId']),
  stop: session(),
  stopCommand: session(['commandId']),
  stopTerminal: session(['terminalId']),
  terminalConnection: session(['terminalId']),
  terminalStatus: session(['terminalId']),
  updateRunner: contract(
    ['runnerId', 'revision', 'name', 'maxConcurrent', 'enabled', 'tags', 'projectIds'],
    [
      'id',
      'organizationId',
      'environmentId',
      'kind',
      'host',
      'repository',
      'online',
      'checkedAt',
      'capabilities',
      'load',
      'backgroundLoad',
      'lastAssignedAt',
      'accessMode',
      'lifecycle',
      'registration',
      'draining',
    ],
  ),
  updateTicket: contract(['taskId', 'revision', 'patch']),
  validateSkill: contract(['files']),
};

const primitiveShapes = {
  startPageIds: 'array', pageOrder: 'array',
  collectionId: 'string', pageId: 'string', draft: 'boolean', body: 'string', aliases: 'array', language: 'string', applicability: 'string', knowledge: 'object', anchor: 'string',
  action: 'string',
  client: 'string',
  pinned: 'boolean',
  question: 'string',
  seq: 'number',
  conversationId: 'string',
  archived: 'boolean',
  sessionId: 'string',
  taskId: ['string', 'number'],
  requestId: 'string',
  questionId: 'string',
  answer: 'string',
  approvalId: 'string',
  attachmentId: 'string',
  mentions: 'array',
  ruleId: 'string',
  instance: 'string',
  workflowRunId: 'string',
  nodeId: 'string',
  attemptInstance: 'string',
  responseId: 'string',
  outcomeId: 'string',
  evidenceId: 'string',
  producer: 'string',
  values: 'object',
  reviewedMaterialDigest: 'string',
  path: 'string',
  name: 'string',
  mime: 'string',
  data: 'string',
  label: 'string',
  boardId: 'string',
  ticketId: 'number',
  revision: 'number',
  runnerId: 'string',
  host: 'string',
  repository: 'string',
  repositories: 'array',
  number: 'number',
  headSha: 'string',
  templateId: 'string',
  context: 'object',
  slug: 'string',
  displayName: 'string',
  principal: 'object',
  scope: 'object',
  roles: 'array',
  membershipId: 'string',
  state: 'string',
  ttlMs: 'number',
  email: 'string',
  domain: 'string',
  domainVerificationId: 'string',
  identityProviderId: 'string',
  protocol: 'string',
  issuer: 'string',
  verifiedDomains: 'array',
  jit: 'object',
  scimEnabled: 'boolean',
  requiredAuthenticationStrength: 'string',
  requireMfa: 'boolean',
  externalGroupId: 'string',
  request: 'object',
  providerId: 'string',
  owner: 'object',
  credentialRef: 'object',
  endpoint: 'object',
  governance: 'object',
  connectionId: 'string',
  expectedRevision: ['string', 'number'],
  evidence: 'object',
  offerings: 'array',
  candidates: 'array',
  purposes: 'array',
  selectors: 'array',
  policy: 'object',
  reason: 'string',
  subject: 'object',
  resource: 'object',
  role: 'string',
  constraints: 'object',
  poolIds: 'array',
  projectIds: 'array',
  authorityCeiling: 'string',
  expectedPlatform: 'object',
  expiresInSeconds: 'number',
  attestation: 'object',
  accessMode: 'string',
  title: 'string',
  description: 'string',
  projectId: 'string',
  teamId: 'string',
  allow: 'boolean',
  decision: 'string',
  id: 'string',
  version: 'number',
  commandId: 'string',
  terminalId: 'string',
  cursor: 'number',
  limit: 'number',
  outcome: 'string',
  eventAction: 'string',
  format: 'string',
  model: 'string',
  scope: ['string', 'object'],
  content: 'string',
  trusted: 'boolean',
  manifest: 'object',
  baseVersion: 'number',
  effectKey: 'string',
  resolution: 'string',
  summary: 'string',
  feedback: 'string',
  mode: 'string',
  workflowId: 'string',
  workflowVersion: 'number',
  workflowRunId: 'string',
  activeTicketId: 'number',
  kind: 'string',
  enabled: 'boolean',
  maxConcurrent: 'number',
  token: 'string',
  credentialValue: 'string',
  confirmStopped: 'boolean',
  environmentId: 'string',
  organizationId: 'string',
  online: 'boolean',
  checkedAt: 'string',
  capabilities: 'object',
  load: 'number',
  backgroundLoad: 'number',
  lastAssignedAt: 'string',
  lifecycle: 'string',
  registration: 'string',
  draining: 'boolean',
  rootId: 'string',
  targetRootId: 'string',
  sourceId: 'string',
  snapshotId: 'string',
  workspaceId: 'string',
  expectedDigest: 'string',
  relativeDirectory: 'string',
  executionIdentity: 'string',
  repositoryId: 'string',
  relevancePath: 'string',
  provenance: 'string',
  writable: 'boolean',
  readable: 'boolean',
  workingDirectory: 'string',
  allowSymlinks: 'boolean',
  selections: 'array',
  skillSelections: 'array',
  accessLimit: 'object',
  breadth: 'string',
  take: 'boolean',
  extensionId: 'string',
  on: 'boolean',
  x: 'number',
  y: 'number',
  dy: 'number',
  key: 'string',
  dataset: 'string',
  afterKey: 'string',
  dueBefore: 'string',
  nextCheckAt: 'string',
  schema: 'object',
  site: 'string',
};

function matches(value, expected) {
  const choices = Array.isArray(expected) ? expected : [expected];
  return choices.some((type) =>
    type === 'array'
      ? Array.isArray(value)
      : type === 'object'
        ? value !== null && typeof value === 'object' && !Array.isArray(value)
        : typeof value === type,
  );
}

export function validateRuntimeCommand(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Runtime command must be an object.');
  const definition = runtimeCommandContracts[input.action];
  if (!definition) throw new Error('Unknown runtime command.');
  if (typeof input.client !== 'string' || !/^[\w-]{8,80}$/.test(input.client))
    throw new Error('A valid client identity is required.');
  const unknown = Object.keys(input).find((key) => !definition.allowed.includes(key));
  if (unknown) throw new Error(`Unsupported field for ${input.action}: ${unknown}.`);
  const missing = definition.required.find(
    (key) => !Object.hasOwn(input, key) || input[key] === undefined,
  );
  if (missing) throw new Error(`Missing field for ${input.action}: ${missing}.`);
  if (['saveSkillSource', 'createSkillSource'].includes(input.action) && !Array.isArray(input.files))
    throw new Error('Source files must be an array.');
  for (const [key, expected] of Object.entries(primitiveShapes)) {
    if (key === 'expectedDigest' && input.action === 'reconcileSkillMutation' && input[key] === null) continue;
    if (input[key] !== undefined && !matches(input[key], expected))
      throw new Error(`Invalid field for ${input.action}: ${key}.`);
  }
  if (['inspectSkillMutation','reconcileSkillMutation'].includes(input.action) &&
      !(Boolean(input.sourceId) !== Boolean(input.rootId && input.relativeDirectory)))
    throw new Error('Choose a skill source or an exact registered destination.');
  if (
    input.action === 'attachContext' &&
    input.path === undefined &&
    (input.name === undefined || input.mime === undefined || input.data === undefined)
  )
    throw new Error('Attach a workspace path or uploaded file.');
  if (
    input.action === 'createProviderConnection' &&
    Boolean(input.credentialRef) === Boolean(input.credentialValue)
  )
    throw new Error('Provide exactly one credential reference or one-time credential value.');
  if (
    input.action === 'configure' &&
    input.workflow !== undefined &&
    typeof input.workflow !== 'string' &&
    input.workflow !== true
  )
    throw new Error('Invalid field for configure: workflow.');
  if (
    ['saveWorkflow', 'saveWorkflowDraft'].includes(input.action) &&
    !matches(input.workflow, 'object')
  )
    throw new Error(`Invalid field for ${input.action}: workflow.`);
  if (input.action === 'saveAutomation' && !matches(input.rule, 'object'))
    throw new Error('Invalid field for saveAutomation: rule.');
  if (input.action === 'decideWorkflowRun' && (Boolean(input.decision) === Boolean(input.outcomeId) ||
      input.decision !== undefined && !['approve', 'requestChanges', 'request_changes'].includes(input.decision)))
    throw new Error('Choose exactly one configured human outcome or legacy decision.');
  if (input.action === 'submitWorkflowHumanResponse' && Buffer.byteLength(JSON.stringify(input.values)) > 16_000)
    throw new Error('Human response is too large.');
  if (input.action === 'captureWorkflowEvidence' && (input.data.length > 5_600_000 || input.name.length > 180 || input.mime.length > 100 ||
      !['document', 'api_snapshot', 'activity_receipt'].includes(input.producer)))
    throw new Error('Workflow evidence is too large or has an unsupported producer.');
  if (
    input.action === 'setPlacement' &&
    input.taskId === undefined &&
    input.projectId === undefined
  )
    throw new Error('Placement requires a ticket or project.');
  if (
    input.action === 'setExecutionProfile' &&
    input.taskId === undefined &&
    input.projectId === undefined
  )
    throw new Error('Execution profile requires a ticket or project.');
  if (
    input.action === 'decide' &&
    input.allow === undefined &&
    !['allow_once', 'allow_chat', 'allow_always', 'deny'].includes(input.decision)
  )
    throw new Error('Choose an approval decision.');
  return input;
}
