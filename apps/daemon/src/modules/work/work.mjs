import { createCatalog } from './catalog.mjs';
import { createTicketActivity } from './activity.mjs';

const commands = [
  'saveProject',
  'createTicket',
  'createRelatedTicket',
  'linkTickets',
  'unlinkTickets',
  'saveTicketConnection',
  'deleteTicketConnection',
  'probeTicketConnection',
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
  'importTickets',
  'saveBoard',
  'deleteBoard',
  'saveBoardTemplate',
  'deleteBoardTemplate',
  'createBoardFromTemplate',
  'setBoardPlacement',
  'clearBoardPlacement',
  'addTicketComment',
  'editTicketComment',
  'deleteTicketComment',
];
const boardCommands = new Set([
  'saveBoard',
  'deleteBoard',
  'saveBoardTemplate',
  'deleteBoardTemplate',
  'createBoardFromTemplate',
  'setBoardPlacement',
  'clearBoardPlacement',
]);

/** Work owns projects, tickets, boards, and their optimistic revisions. */
export function createWork({ afterCommand = async (_command, result) => result, ...dependencies }) {
  const catalog = createCatalog(dependencies);
  const activity = createTicketActivity(dependencies);
  const legacyTicketWaitAliases = new Set(['ticket_message_received', 'ticket_source_updated', 'ticket_updated']);
  return {
    id: 'work',
    commands,
    catalog,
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
    snapshot({ id, scope } = {}) {
      const value = catalog.snapshot();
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
        ...(ticketActivity ? { ticketActivity } : {}),
      };
    },
    async command(command, context) {
      if (activity.commands.includes(command.action)) return activity.command(command, context);
      const before = activity.before(command);
      const result = await (boardCommands.has(command.action)
        ? catalog.boards.command(command)
        : catalog.command(command));
      await activity.observe(command, result, before, context?.principal);
      await catalog.workflowEvents.recordCommand(command, result);
      return afterCommand(command, result, context);
    },
  };
}
