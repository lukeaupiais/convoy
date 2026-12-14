import { createCatalog } from './catalog.mjs';
import { createTicketActivity } from './activity.mjs';
import { createPullRequests } from './pull-requests.mjs';
import { createMentions } from './mentions.mjs';
import { createProjectSecrets } from './secrets.mjs';
import { createSprints } from './sprints.mjs';
import { createWorkTypes } from './work-types.mjs';
import { createProduction } from './production.mjs';
import { agentAssignee, agentLabel, migrateAssignees, validAssignee, validReviewer } from './assignee.mjs';

const commands = [
  'saveProject',
  'createTicket',
  'createRelatedTicket',
  'linkTickets',
  'unlinkTickets',
  'saveTicketConnection',
  'deleteTicketConnection',
  'probeTicketConnection',
  'browseTicketSource',
  'saveSourceMapping',
  'previewExternalTickets',
  'publishTicket',
  'reconcileTicketPublish',
  'syncExternalTicket',
  'syncExternalTicketThread',
  'postExternalTicketReply',
  'setExternalTicketStatus',
  'reconcileExternalTicketReply',
  'importExternalTickets',
  'saveTicketImportBinding',
  'syncTicketImportBinding',
  'updateTicket',
  'attachTicketFile',
  'removeTicketFile',
  'attachProjectFile',
  'removeProjectFile',
  'importTickets',
  'saveBoard',
  'deleteBoard',
  'saveBoardTemplate',
  'deleteBoardTemplate',
  'createBoardFromTemplate',
  'setBoardPlacement',
  'addTicketComment',
  'editTicketComment',
  'deleteTicketComment',
  'readTicketActivity',
];
const boardCommands = new Set([
  'saveBoard',
  'deleteBoard',
  'saveBoardTemplate',
  'deleteBoardTemplate',
  'createBoardFromTemplate',
  'setBoardPlacement',
]);

/** Work owns projects, tickets, boards, and their optimistic revisions. */
export function createWork({
  afterCommand = async (_command, result) => result,
  isProjectMember = async () => false,
  ...dependencies
}) {
  const workTypes = createWorkTypes(dependencies);
  dependencies = { ...dependencies, workTypes };
  const catalog = createCatalog(dependencies);
  const mentions = createMentions({ ...dependencies, isProjectMember });
  const activity = createTicketActivity({ ...dependencies, mentions });
  const pullRequests = createPullRequests(dependencies);
  const secrets = createProjectSecrets(dependencies);
  const sprints = createSprints(dependencies);
  const production = createProduction(dependencies);
  const { state, save } = dependencies;
  migrateAssignees(state);
  const ticket = (id) => state.tickets.find((value) => value.id === id);
  /** Split assignee fields from an update so the catalog sees only the fields it owns. */
  async function assigneeChange(command) {
    if (command.action !== 'updateTicket' || !command.patch || typeof command.patch !== 'object') return null;
    const { assignee, reviewerId, ...patch } = command.patch;
    if (assignee === undefined && reviewerId === undefined) return null;
    const current = ticket(command.taskId);
    if (!current) return null;
    const change = {
      ...(assignee !== undefined
        ? { assignee: await validAssignee(assignee, current.projectId, isProjectMember) }
        : {}),
      ...(reviewerId !== undefined
        ? { reviewerId: await validReviewer(reviewerId, current.projectId, isProjectMember) }
        : {}),
    };
    if (change.assignee !== undefined) patch.agent = agentLabel(change.assignee);
    return { command: { ...command, patch }, change };
  }
  /** Apply what a command changed about who owns a ticket, after the catalog accepted it. */
  function applyAssignees(command, result, before, assigned, principal) {
    if (command.action === 'updateTicket') {
      const value = ticket(command.taskId);
      const previous = before.get(command.taskId);
      if (!value || !previous) return;
      if (assigned?.change.assignee !== undefined) value.assignee = assigned.change.assignee;
      else if (value.agent !== previous.agent) value.assignee = agentAssignee(value.agent);
      if (assigned?.change.reviewerId !== undefined) {
        if (assigned.change.reviewerId) value.reviewerId = assigned.change.reviewerId;
        else delete value.reviewerId;
      }
    }
    if ((command.action === 'createTicket' || command.action === 'createRelatedTicket') && result?.id && !before.has(result.id)) {
      const value = ticket(result.id);
      if (!value) return;
      value.assignee = agentAssignee(value.agent);
      if (principal?.kind === 'user') value.reporterId = principal.userId;
    }
  }
  const legacyTicketWaitAliases = new Set(['ticket_message_received', 'ticket_source_updated', 'ticket_updated']);
  const work = {
    id: 'work',
    commands: [...commands, ...pullRequests.commands, ...mentions.commands, ...sprints.commands, ...secrets.commands, ...production.commands, ...workTypes.commands],
    catalog,
    pullRequests,
    secrets,
    activity,
    workflowEvents: catalog.workflowEvents,
    validateWorkflowWait({ descriptor, wait }) {
      const isWorkEvent = descriptor.source?.owner === 'work';
      if (!isWorkEvent && (wait.ticketSource !== undefined || wait.relationKind !== undefined || wait.status !== undefined))
        throw new Error('Ticket wait constraints are only available for Work events.');
      return true;
    },
    matchesWorkflowWait({ descriptor, wait, run, accepted }) {
      if (descriptor.source?.owner !== 'work') return undefined;
      const hasExplicitTicketScope = wait.ticketSource !== undefined || wait.relationKind !== undefined || wait.status !== undefined;
      if (!hasExplicitTicketScope && !legacyTicketWaitAliases.has(wait.event)) return true;
      return catalog.matchesWorkflowWait({ ticketId: accepted.payload?.ticketId, activeTicketId: run.activeTicketId,
        ticketSource: wait.ticketSource ?? 'active_ticket', relationKind: wait.relationKind, status: wait.status,
        acceptedStatus: accepted.payload?.status });
    },
    snapshot({ id, scope, principal } = {}) {
      const catalogValue = {
        ...catalog.snapshot(),
        githubConnections: structuredClone(state.githubConnections),
        // Each person sees only the mentions waiting on them.
        mentions: principal?.kind === 'user' ? structuredClone(mentions.open(principal.userId)) : [],
        // Who turned on Fix CI and merge stays on the daemon.
        pullRequests: state.pullRequests.map(({ autoMerge, ...pull }) =>
          structuredClone(autoMerge ? { ...pull, autoMerge: { ...autoMerge, principal: undefined } } : pull)),
        projectSecrets: secrets.list(),
        sprints: structuredClone(state.sprints),
        productionSources: structuredClone(state.productionSources),
        productionErrorLinks: structuredClone(state.productionErrorLinks),
      };
      // Tickets created by imports or older paths read their assignee from the agent label.
      const value = {
        ...catalogValue,
        tickets: catalogValue.tickets.map((value) =>
          Object.hasOwn(value, 'assignee') ? value : { ...value, assignee: agentAssignee(value.agent) },
        ),
      };
      // Activity travels only with one ticket's detail, never with board polling.
      const detail = /^\d+$/.test(String(id ?? '')) ? Number(id) : null;
      const detailTicket = detail !== null && value.tickets.find((ticket) => ticket.id === detail);
      const ticketActivity = detailTicket && (!scope || scope.projectIds.includes(detailTicket.projectId))
        ? activity.entries(detail)
        : undefined;
      if (!scope) return ticketActivity ? { ...value, ticketActivity } : value;
      const projectIds = new Set(scope.projectIds);
      return {
        projects: value.projects.filter((project) => projectIds.has(project.id)),
        tickets: value.tickets.filter((ticket) => projectIds.has(ticket.projectId)),
        ticketRelations: value.ticketRelations.filter((link) =>
          value.tickets.some((ticket) => ticket.id === link.sourceTicketId && projectIds.has(ticket.projectId)) &&
          value.tickets.some((ticket) => ticket.id === link.targetTicketId && projectIds.has(ticket.projectId))),
        ticketConnections: value.ticketConnections.filter((connection) =>
          value.projects.some((project) => projectIds.has(project.id) && project.organizationId === connection.organizationId),
        ),
        ticketImportBindings: value.ticketImportBindings.filter((binding) => projectIds.has(binding.projectId)),
        ticketImportMemberships: value.ticketImportMemberships.filter((membership) =>
          value.ticketImportBindings.some((binding) => binding.id === membership.bindingId && projectIds.has(binding.projectId))),
        ticketThreads: value.ticketThreads.filter((thread) => projectIds.has(value.tickets.find((ticket) => ticket.id === thread.ticketId)?.projectId)),
        ticketReplies: value.ticketReplies.filter((reply) => projectIds.has(value.tickets.find((ticket) => ticket.id === reply.ticketId)?.projectId)),
        sprints: value.sprints.filter((sprint) => projectIds.has(sprint.projectId)),
        ticketStatusChanges: value.ticketStatusChanges.filter((change) => projectIds.has(value.tickets.find((ticket) => ticket.id === change.ticketId)?.projectId)),
        boards: value.boards
          .filter(
            (board) =>
              (scope.includeUnowned && board.projectIds.length === 0) ||
              board.projectIds.some((projectId) => projectIds.has(projectId)),
          )
          .map((board) => ({
            ...board,
            projectIds: board.projectIds.filter((projectId) => projectIds.has(projectId)),
            tickets: board.tickets.filter((ticket) =>
              value.tickets.some(
                (candidate) =>
                  candidate.id === ticket.ticketId && projectIds.has(candidate.projectId),
              ),
            ),
          })),
        boardTemplates: value.boardTemplates,
        githubConnections: value.githubConnections.filter((connection) =>
          value.projects.some((project) => projectIds.has(project.id) && project.organizationId === connection.organizationId),
        ),
        mentions: value.mentions.filter((mention) =>
          projectIds.has(value.tickets.find((ticket) => ticket.id === mention.ticketId)?.projectId)),
        pullRequests: value.pullRequests.filter((pull) =>
          projectIds.has(value.tickets.find((ticket) => ticket.id === pull.ticketId)?.projectId)),
        projectSecrets: value.projectSecrets.filter((secret) => projectIds.has(secret.projectId)),
        productionSources: value.productionSources.filter((source) => projectIds.has(source.projectId)),
        productionErrorLinks: value.productionErrorLinks.filter((link) => projectIds.has(link.projectId)),
        ...(ticketActivity ? { ticketActivity } : {}),
      };
    },
    async command(command, context) {
      if (activity.commands.includes(command.action)) return activity.command(command, context);
      if (pullRequests.commands.includes(command.action)) return pullRequests.command(command, context);
      if (command.action === 'createTicketFromError' || command.action === 'createTicketFromAlert') {
        const plan = await production.ticketFromSignal(command);
        if (plan.ticketId !== undefined) return state.tickets.find((ticket) => ticket.id === plan.ticketId);
        const ticket = await work.command(plan.command, context);
        await production.linkSignal(plan.link, ticket);
        return ticket;
      }
      if (production.commands.includes(command.action)) return production.command(command);
      if (mentions.commands.includes(command.action) || secrets.commands.includes(command.action)) {
        const result = await (mentions.commands.includes(command.action) ? mentions : secrets).command(command, context);
        await save();
        return result;
      }
      if (workTypes.commands.includes(command.action)) {
        const result = workTypes.command(command);
        await save();
        return result;
      }
      if (sprints.commands.includes(command.action)) {
        const result = sprints.command(command);
        await save();
        return result;
      }
      const planned = sprints.planningChange(command);
      const assigned = await assigneeChange(planned?.command ?? command);
      const accepted = assigned?.command ?? planned?.command ?? command;
      const before = activity.before(accepted);
      const result = await (boardCommands.has(accepted.action)
        ? catalog.boards.command(accepted)
        : catalog.command(accepted));
      applyAssignees(accepted, result, before, assigned, context?.principal);
      sprints.applyPlanning(accepted, planned, result);
      workTypes.ensure();
      await save();
      await activity.observe(accepted, result, before, context?.principal);
      await catalog.workflowEvents.recordCommand(accepted, result);
      return afterCommand(accepted, result, context);
    },
  };
  return work;
}
