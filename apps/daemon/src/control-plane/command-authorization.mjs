const denied = () => {
  throw new Error('Not authorized.');
};

const localOnly = new Set([
  // These legacy resources do not carry tenant ownership yet. Until they do,
  // only the deployment bootstrap principal may mutate or export them.
  'deleteBoardTemplate',
  'saveBoardTemplate',
]);

const projectWrite = new Set([
  'attachProjectFile',
  'removeProjectFile',
  'attachTicketFile',
  'createTicket',
  'importTickets',
  'removeTicketFile',
  'updateTicket',
  'importExternalTickets',
]);

/**
 * Resolve command authority from persisted resource ownership. Caller supplied
 * organization/project fields are only used when creating a new resource.
 */
const memoryCommands = ['saveMemory', 'deleteMemory', 'restoreMemory', 'keepMemorySuggestion', 'dismissMemorySuggestion', 'setMemoryPolicy'];

export function createCommandAuthorization({
  state,
  knowledgeAccess,
  datasetAccess,
  contextFor,
  requireProjectPermission,
  requireOrganizationPermission,
  isBootstrapPrincipal,
  memoryScope,
}) {
  const project = (id) => state.projects.find((value) => value.id === id);
  const ticket = (id) => state.tickets.find((value) => String(value.id) === String(id));
  const board = (id) => state.boards?.find((value) => value.id === id);
  const environment = (id) => state.environments?.find((value) => value.id === id);
  const runner = (id) => state.runners?.find((value) => value.id === id);
  const pool = (id) => state.runnerPools?.find((value) => value.id === id);
  const session = (id) => state.sessions?.[String(id)];

  function selectedOrganization(client, actor) {
    return contextFor(client, actor)?.organizationId;
  }

  async function organization(
    organizationId,
    permission,
    command,
    actor,
    { requireSelected = true } = {},
  ) {
    if (
      !organizationId ||
      (requireSelected && selectedOrganization(command.client, actor) !== organizationId)
    )
      denied();
    await requireOrganizationPermission(actor, organizationId, permission);
  }

  async function projectId(id, permission, command, actor) {
    const value = project(id);
    if (!value || selectedOrganization(command.client, actor) !== value.organizationId) denied();
    await requireProjectPermission(value.id, permission, actor);
    return value;
  }

  async function projectIds(ids, permission, command, actor) {
    if (!Array.isArray(ids) || ids.length === 0) denied();
    let organizationId;
    for (const id of new Set(ids)) {
      const value = await projectId(id, permission, command, actor);
      organizationId ??= value.organizationId;
      if (organizationId !== value.organizationId) denied();
    }
    return organizationId;
  }

  async function ticketId(id, permission, command, actor) {
    const value = ticket(id);
    if (!value) denied();
    await projectId(value.projectId, permission, command, actor);
    return value;
  }

  async function boardId(id, permission, command, actor) {
    const value = board(id);
    if (!value) denied();
    if (value.projectIds.length === 0) {
      if (!isBootstrapPrincipal(actor)) denied();
      return value;
    }
    await projectIds(value.projectIds, permission, command, actor);
    return value;
  }

  async function executionResource(value, command, actor) {
    if (!value?.organizationId) denied();
    await organization(value.organizationId, 'environment.manage', command, actor);
    return value;
  }

  async function authorize(command, actor) {
    const projectResource = knowledgeAccess?.(command) ?? datasetAccess?.(command);
    if (projectResource) {
      await projectId(projectResource.projectId, projectResource.permission, command, actor);
      return;
    }
    if (command.action === 'validateSkill') return;
    if (localOnly.has(command.action)) {
      if (!isBootstrapPrincipal(actor)) denied();
      return;
    }

    if (command.action === 'saveProject') {
      const existing = command.id ? project(command.id) : undefined;
      const organizationId =
        existing?.organizationId ??
        command.organizationId ??
        selectedOrganization(command.client, actor);
      await organization(organizationId, 'project.manage', command, actor, {
        requireSelected: false,
      });
      if (
        command.teamId &&
        !state.organizations?.teams?.some(
          (candidate) =>
            candidate.id === command.teamId &&
            candidate.organizationId === organizationId &&
            candidate.state === 'active',
        )
      )
        denied();
      return;
    }

    if (command.action === 'saveTicketConnection') {
      const existing = command.id ? state.ticketConnections?.find((value) => value.id === command.id) : undefined;
      if (command.id && !existing) denied();
      if (existing && existing.organizationId !== command.organizationId) denied();
      await organization(command.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'browseTicketSource') {
      await organization(command.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'saveGithubConnection') {
      const existing = command.id ? state.githubConnections?.find((value) => value.id === command.id) : undefined;
      if (command.id && !existing) denied();
      if (existing && existing.organizationId !== command.organizationId) denied();
      await organization(command.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (['deleteGithubConnection', 'probeGithubConnection', 'syncGithubConnection'].includes(command.action)) {
      const existing = state.githubConnections?.find((value) => value.id === command.id);
      if (!existing) denied();
      await organization(existing.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'linkPullRequest') {
      const value = await ticketId(command.ticketId, 'project.write', command, actor);
      const connection = state.githubConnections?.find((item) => item.id === command.connectionId);
      if (!connection || project(value.projectId)?.organizationId !== connection.organizationId) denied();
      return;
    }
    if (['unlinkPullRequest', 'pullRequestDiff', 'reviewPullRequest', 'setAutoMerge'].includes(command.action)) {
      const link = state.pullRequests?.find((value) => value.id === command.id);
      if (!link) denied();
      await ticketId(link.ticketId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'createRelatedTicket' || command.action === 'linkTickets') {
      const source = await ticketId(command.sourceTicketId, 'project.write', command, actor);
      if (command.action === 'linkTickets') {
        const target = await ticketId(command.targetTicketId, 'project.write', command, actor);
        if (source.projectId !== target.projectId) denied();
      }
      if (command.boardId) {
        const targetBoard = board(command.boardId);
        if (!targetBoard?.projectIds.includes(source.projectId)) denied();
      }
      return;
    }
    if (['saveProductionSource', 'deleteProductionSource', 'probeProductionSource'].includes(command.action)) {
      await projectId(command.projectId, 'project.manage', command, actor);
      return;
    }
    if (['productionErrors', 'productionError', 'productionDeploys', 'productionAlerts', 'createTicketFromError', 'createTicketFromAlert'].includes(command.action)) {
      await projectId(command.projectId, 'project.write', command, actor);
      return;
    }
    if (['addTicketComment', 'readTicketActivity', 'openPluginSurface', 'callPluginSurfaceTool'].includes(command.action)) {
      await ticketId(command.ticketId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'saveProjectSecret' || command.action === 'deleteProjectSecret') {
      const existing = command.id ? state.projectSecrets?.find((value) => value.id === command.id) : undefined;
      if (command.id && !existing) denied();
      await projectId(existing?.projectId ?? command.projectId, 'project.manage', command, actor);
      return;
    }
    if (command.action === 'saveWorkTypes') {
      await projectId(command.projectId, 'project.manage', command, actor);
      return;
    }
    if (command.action === 'saveSprint' && !command.id) {
      await projectId(command.projectId, 'project.write', command, actor);
      return;
    }
    if (['saveSprint', 'deleteSprint', 'startSprint', 'completeSprint'].includes(command.action)) {
      const sprint = state.sprints?.find((value) => value.id === command.id);
      if (!sprint) denied();
      await projectId(sprint.projectId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'dismissMention') {
      const mention = state.mentions?.find((value) => value.id === command.id);
      if (!mention) denied();
      await ticketId(mention.ticketId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'editTicketComment' || command.action === 'deleteTicketComment') {
      const entry = state.ticketActivity?.find((value) => value.id === command.entryId);
      if (!entry) denied();
      await ticketId(entry.ticketId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'unlinkTickets') {
      const relation = state.ticketRelations?.find((value) => value.id === command.relationId);
      if (!relation) denied();
      await ticketId(relation.sourceTicketId, 'project.write', command, actor);
      await ticketId(relation.targetTicketId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'deleteTicketConnection' || command.action === 'probeTicketConnection' || command.action === 'saveSourceMapping') {
      const existing = state.ticketConnections?.find((value) => value.id === command.id);
      if (!existing) denied();
      await organization(existing.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'publishTicket') {
      const value = await ticketId(command.ticketId, 'project.write', command, actor);
      const connection = state.ticketConnections?.find((item) => item.id === command.connectionId);
      if (!connection || project(value.projectId)?.organizationId !== connection.organizationId) denied();
      return;
    }
    if (command.action === 'reconcileTicketPublish') {
      const value = await ticketId(command.ticketId, 'project.write', command, actor);
      await organization(project(value.projectId).organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'syncExternalTicket') {
      await ticketId(command.ticketId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'syncExternalTicketThread') {
      const value = await ticketId(command.ticketId, 'project.write', command, actor);
      const connection = state.ticketConnections?.find((item) => item.id === command.connectionId);
      if (!connection || project(value.projectId)?.organizationId !== connection.organizationId) denied();
      return;
    }
    if (command.action === 'postExternalTicketReply' || command.action === 'setExternalTicketStatus') {
      const value = await ticketId(command.ticketId, 'project.write', command, actor);
      const connection = state.ticketConnections?.find((item) => item.id === command.connectionId);
      if (!connection || project(value.projectId)?.organizationId !== connection.organizationId) denied();
      return;
    }
    if (command.action === 'reconcileExternalTicketReply') {
      const reply = state.ticketReplies?.find((value) => value.id === command.requestId);
      if (!reply) denied();
      await ticketId(reply.ticketId, 'project.write', command, actor);
      await organization(project(ticket(reply.ticketId).projectId).organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'importExternalTickets') {
      const value = await projectId(command.projectId, 'project.write', command, actor);
      const connection = state.ticketConnections?.find((item) => item.id === command.connectionId);
      if (!connection || value.organizationId !== connection.organizationId) denied();
      return;
    }
    if (command.action === 'saveTicketImportBinding' || command.action === 'syncTicketImportBinding') {
      const existing = state.ticketImportBindings?.find((value) => value.id === command.id);
      if (command.action === 'syncTicketImportBinding' && !existing) denied();
      if (command.id && !existing) denied();
      const value = await projectId(existing?.projectId ?? command.projectId, 'project.write', command, actor);
      const connection = state.ticketConnections?.find((item) => item.id === (existing?.connectionId ?? command.connectionId));
      if (!connection || connection.organizationId !== value.organizationId) denied();
      if (existing && command.action === 'saveTicketImportBinding' &&
        (command.projectId !== existing.projectId || command.connectionId !== existing.connectionId)) denied();
      return;
    }
    if (projectWrite.has(command.action)) {
      const id = command.projectId ?? ticket(command.taskId)?.projectId;
      await projectId(id, 'project.write', command, actor);
      return;
    }

    if (command.action === 'saveBoard') {
      const existing = command.id ? board(command.id) : undefined;
      if (command.id && !existing) denied();
      const requestedProjectIds =
        command.projectIds ??
        (isBootstrapPrincipal(actor)
          ? state.projects
              .filter(
                (value) => value.organizationId === selectedOrganization(command.client, actor),
              )
              .map((value) => value.id)
          : undefined);
      if ((existing?.projectIds ?? requestedProjectIds)?.length === 0) {
        if (!isBootstrapPrincipal(actor)) denied();
        return;
      }
      // Existing ownership is authoritative; additions must be authorized too.
      await projectIds(
        existing?.projectIds ?? requestedProjectIds,
        'project.write',
        command,
        actor,
      );
      if (command.projectIds) await projectIds(command.projectIds, 'project.write', command, actor);
      const policyChanged = command.creationPolicy &&
        JSON.stringify(command.creationPolicy) !== JSON.stringify(existing?.creationPolicy ?? { mode: 'convoy' });
      const destinationsChanged = command.destinationConnectionIds &&
        JSON.stringify([...command.destinationConnectionIds].sort()) !== JSON.stringify([...(existing?.destinationConnectionIds ?? [])].sort());
      if (policyChanged || destinationsChanged) await projectIds(
        existing?.projectIds ?? requestedProjectIds,
        'project.manage', command, actor,
      );
      return;
    }
    if (command.action === 'deleteBoard') {
      await boardId(command.id, 'project.write', command, actor);
      return;
    }
    if (command.action === 'createBoardFromTemplate') {
      await projectIds(command.projectIds, 'project.write', command, actor);
      return;
    }
    if (command.action === 'setBoardPlacement') {
      const targetBoard = await boardId(command.boardId, 'project.write', command, actor);
      const targetTicket = await ticketId(command.ticketId, 'project.write', command, actor);
      if (!targetBoard.projectIds.includes(targetTicket.projectId)) denied();
      return;
    }

    if (command.action === 'connectRemote') {
      const organizationId = await projectIds(command.projectIds, 'project.manage', command, actor);
      if (command.organizationId && command.organizationId !== organizationId) denied();
      await organization(organizationId, 'environment.manage', command, actor);
      return;
    }
    if (command.action === 'registerRunner') {
      const targetEnvironment = command.environmentId
        ? environment(command.environmentId)
        : undefined;
      if (command.environmentId && !targetEnvironment) denied();
      const organizationId =
        targetEnvironment?.organizationId ??
        command.organizationId ??
        selectedOrganization(command.client, actor);
      await organization(organizationId, 'environment.manage', command, actor);
      if (command.projectIds?.length) {
        const projectsOrganization = await projectIds(
          command.projectIds,
          'project.manage',
          command,
          actor,
        );
        if (projectsOrganization !== organizationId) denied();
      }
      return;
    }
    if (command.action === 'probeRunner' || command.action === 'updateRunner') {
      const value = await executionResource(runner(command.runnerId), command, actor);
      if (command.organizationId && command.organizationId !== value.organizationId) denied();
      if (command.projectIds?.length) {
        const projectsOrganization = await projectIds(
          command.projectIds,
          'project.manage',
          command,
          actor,
        );
        if (projectsOrganization !== value.organizationId) denied();
      }
      return;
    }
    if (command.action === 'saveEnvironment') {
      const existing = command.id ? environment(command.id) : undefined;
      if (command.id && !existing) denied();
      const organizationId =
        existing?.organizationId ??
        command.organizationId ??
        selectedOrganization(command.client, actor);
      if (existing && command.organizationId && command.organizationId !== organizationId) denied();
      await organization(organizationId, 'environment.manage', command, actor);
      return;
    }
    if (command.action === 'saveRunnerPool') {
      const existing = command.id ? pool(command.id) : undefined;
      if (command.id && !existing) denied();
      const resolvedRunners = (command.runnerIds ?? []).map(runner);
      if (resolvedRunners.some((value) => !value)) denied();
      const organizationId =
        existing?.organizationId ??
        command.organizationId ??
        resolvedRunners[0]?.organizationId ??
        selectedOrganization(command.client, actor);
      if (existing && command.organizationId && command.organizationId !== organizationId) denied();
      if (resolvedRunners.some((value) => value.organizationId !== organizationId)) denied();
      await organization(organizationId, 'environment.manage', command, actor);
      return;
    }
    if (command.action === 'setProjectDatabase') {
      await projectId(command.projectId, 'project.manage', command, actor);
      return;
    }
    if (['saveDataQuery', 'deleteDataQuery', 'saveScheduledTask', 'deleteScheduledTask', 'runScheduledTask'].includes(command.action)) {
      await projectId(command.projectId, 'project.write', command, actor);
      return;
    }
    if (memoryCommands.includes(command.action)) {
      // A person's own memory is theirs alone; the rest follows who may change the project or workspace.
      const scope = memoryScope?.(command);
      if (!scope) denied();
      if (scope.kind === 'user') {
        if (scope.id !== (actor?.kind === 'user' ? actor.userId : 'local')) denied();
      } else if (scope.kind === 'project') await projectId(scope.id, 'project.write', command, actor);
      else if (scope.kind === 'organization') await organization(scope.id, 'organization.manage', command, actor);
      else {
        const owner = state.workflows?.findLast((value) => value.id === scope.id);
        if (owner?.projectId) await projectId(owner.projectId, 'project.manage', command, actor);
        else await organization(owner?.organizationId, 'organization.manage', command, actor);
      }
      return;
    }
    if (['setPlacement', 'setExecutionProfile', 'setAgentAccessLimit', 'addApprovedSite', 'removeApprovedSite'].includes(command.action)) {
      const id = command.taskId ? ticket(command.taskId)?.projectId : command.projectId;
      await projectId(id, 'project.manage', command, actor);
      return;
    }

    if (command.action === 'setProjectProfile' || command.action === 'publishRuntimeDefinition') {
      await projectId(command.projectId, 'project.manage', command, actor);
      return;
    }
    if (command.action === 'setScheduler') {
      await organization(command.organizationId, 'environment.manage', command, actor);
      return;
    }
    if (command.action === 'setWorkflowCompositionPolicy') {
      if (command.projectId) {
        const value = await projectId(command.projectId, 'project.manage', command, actor);
        if (value.organizationId !== command.organizationId) denied();
      } else await organization(command.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (
      [
        'exportSkill',
        'publishExtension',
        'publishProfile',
        'publishSkill',
        'setToolEnabled',
      ].includes(command.action)
    ) {
      await organization(command.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'saveWorkflow' || command.action === 'saveWorkflowDraft') {
      if (command.projectId) {
        await projectId(command.projectId, 'project.manage', command, actor);
      } else {
        await organization(command.organizationId, 'organization.manage', command, actor);
      }
      return;
    }
    if (command.action === 'saveAutomation') {
      const existing = state.automations?.find((value) => value.id === command.rule?.id);
      await projectId(existing?.projectId ?? command.rule?.projectId, 'project.manage', command, actor);
      return;
    }
    if (command.action === 'deleteAutomation') {
      const existing = state.automations?.find((value) => value.id === command.id && !value.deleted);
      if (!existing) denied();
      await projectId(existing.projectId, 'project.manage', command, actor);
      return;
    }
    if (command.action === 'removeApprovalRule') {
      const rule = state.approvalRules.find((candidate) => candidate.id === command.ruleId);
      if (!rule) denied();
      if (rule.projectId) await projectId(rule.projectId, 'project.manage', command, actor);
      else await organization(rule.organizationId, 'organization.manage', command, actor);
      return;
    }
    if (command.action === 'publishInstruction') {
      if (command.scope === 'project') {
        await projectId(
          command.projectId ??
            command.target ??
            (isBootstrapPrincipal(actor) ? state.projects[0]?.id : undefined),
          'project.manage',
          command,
          actor,
        );
        return;
      }
      if (command.scope === 'task') {
        const targetSession = session(command.target);
        if (!targetSession?.projectId) denied();
        await projectId(targetSession.projectId, 'project.manage', command, actor);
        return;
      }
      if (command.scope === 'environment') {
        const target = environment(command.target) ?? runner(command.target);
        await executionResource(target, command, actor);
        return;
      }
      if (command.scope === 'organization') {
        if (!command.target && isBootstrapPrincipal(actor)) return;
        await organization(command.target, 'organization.manage', command, actor);
        return;
      }
      if (!isBootstrapPrincipal(actor)) denied();
      return;
    }

    if (command.action === 'updateChat' || command.action === 'deleteChat') {
      const chat = state.conversations?.find((value) => value.id === command.conversationId);
      if (!chat) denied();
      if (!chat.projectId && isBootstrapPrincipal(actor)) return;
      await projectId(chat.projectId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'createConversation') {
      if (!command.projectId && isBootstrapPrincipal(actor)) return;
      await projectId(command.projectId, 'project.write', command, actor);
      return;
    }
    if (command.action === 'openCode' || command.action === 'trustCode') {
      await projectId(command.projectId, 'project.execute', command, actor);
      return;
    }
    if (command.action === 'openTicketConversation' || command.action === 'runTicket') {
      await ticketId(command.ticketId, 'project.execute', command, actor);
      return;
    }
    if (command.action === 'ensure') {
      const existing = ticket(command.taskId);
      if (existing) await projectId(existing.projectId, 'project.write', command, actor);
      else if (!isBootstrapPrincipal(actor)) denied();
      return;
    }
    if (command.action === 'probeModel') {
      const context = contextFor(command.client, actor);
      if (!context) denied();
      await requireOrganizationPermission(actor, context.organizationId, 'provider.use');
      return;
    }
  }

  async function authorizeSessionReferences(command, actor) {
    if (['linkTicket', 'requestExecution'].includes(command.action))
      await ticketId(command.ticketId, 'project.write', command, actor);
    if (command.action === 'configure' && command.runnerId)
      await executionResource(runner(command.runnerId), command, actor);
  }

  return { authorize, authorizeSessionReferences };
}
