import { randomUUID } from 'node:crypto';
import { ToolInputError } from './protocol.mjs';
import { TICKET_WIDGET_URI } from './ticket-widget.mjs';

const PRIORITIES = ['Low', 'Medium', 'High'];
const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const ticketId = {
  type: 'integer',
  minimum: 1,
  description: 'The ticket number, e.g. 42 for #42.',
};
const assignee = {
  type: 'string',
  description: '"me", "unassigned", an agent name, or a teammate\'s name or user id.',
};

/**
 * Ticket tools over Convoy's runtime API. `api.snapshot()` returns the runtime overview and
 * `api.command(action, input)` runs one runtime command and returns its result.
 */
export function ticketTools(api) {
  return [
    {
      name: 'list_projects',
      title: 'List projects',
      description:
        'Lists the Convoy projects you can see, with their board statuses and work types.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: read,
      async run() {
        const state = await api.snapshot();
        return {
          projects: state.projects.map((project) => ({
            id: project.id,
            name: project.name,
            description: project.description || undefined,
            statuses: statusesFor(state, project.id),
            workTypes: (project.workTypes ?? []).map((type) => type.name),
          })),
        };
      },
    },
    {
      name: 'search_tickets',
      title: 'Search tickets',
      description:
        'Finds tickets by text, project, status or assignee. Returns the newest first, without descriptions; use get_ticket for one ticket in full.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Words to find in the title or description.' },
          projectId: { type: 'string' },
          status: { type: 'string', description: 'A board column, e.g. "In progress".' },
          assignee,
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
        },
        additionalProperties: false,
      },
      annotations: read,
      async run(args) {
        const state = await api.snapshot();
        const words = String(args.text ?? '')
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        const wanted =
          args.assignee === undefined ? undefined : resolveAssignee(state, args.assignee);
        const matches = state.tickets
          .filter((ticket) => !args.projectId || ticket.projectId === args.projectId)
          .filter((ticket) => !args.status || same(ticket.status, args.status))
          .filter((ticket) => wanted === undefined || sameAssignee(ticket.assignee ?? null, wanted))
          .filter((ticket) => {
            const haystack = `#${ticket.id} ${ticket.title} ${ticket.description}`.toLowerCase();
            return words.every((word) => haystack.includes(word));
          })
          .sort((a, b) => b.id - a.id);
        const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);
        return {
          total: matches.length,
          tickets: matches.slice(0, limit).map((ticket) => summary(state, ticket)),
        };
      },
    },
    {
      name: 'get_ticket',
      title: 'Open a ticket',
      description: 'Opens one ticket: its fields, description, sub-tasks and comments.',
      // Hosts that support MCP Apps show the ticket as a card.
      _meta: { ui: { resourceUri: TICKET_WIDGET_URI } },
      inputSchema: {
        type: 'object',
        properties: { ticketId },
        required: ['ticketId'],
        additionalProperties: false,
      },
      annotations: read,
      async run(args) {
        const state = await api.snapshot();
        const ticket = findTicket(state, args.ticketId);
        const { entries } = await api.command('readTicketActivity', {
          ticketId: ticket.id,
          beforeSequence: Number.MAX_SAFE_INTEGER,
        });
        return {
          ...summary(state, ticket),
          description: ticket.description,
          label: ticket.label || undefined,
          reporter: personName(state, ticket.reporterId),
          parentId: ticket.parentId,
          startDate: ticket.startDate,
          dueDate: ticket.dueDate,
          customFields: ticket.customFields,
          subTasks: state.tickets
            .filter((child) => child.parentId === ticket.id)
            .map((child) => ({ id: child.id, title: child.title, status: child.status })),
          comments: entries
            .filter((entry) => entry.kind === 'comment' && 'body' in entry.data)
            .slice(-30)
            .map((entry) => ({
              by: actorName(state, entry.actor),
              at: entry.at,
              body: entry.data.body,
            })),
        };
      },
    },
    {
      name: 'create_ticket',
      title: 'Create a ticket',
      description: 'Creates a ticket. The project may be left out when there is only one.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 500 },
          description: { type: 'string', description: 'Markdown.' },
          projectId: { type: 'string' },
          status: { type: 'string', description: 'A board column; defaults to the first.' },
          priority: { type: 'string', enum: PRIORITIES },
          workType: { type: 'string', description: 'e.g. Task, Bug, Story, Epic.' },
          parentId: { type: 'integer', description: 'Create it as a sub-task of this ticket.' },
          assignee,
        },
        required: ['title'],
        additionalProperties: false,
      },
      annotations: write,
      async run(args) {
        const state = await api.snapshot();
        const parent = args.parentId === undefined ? undefined : findTicket(state, args.parentId);
        const projectId = args.projectId ?? parent?.projectId ?? onlyProject(state);
        if (!state.projects.some((project) => project.id === projectId))
          throw new ToolInputError(`No project "${projectId}". Call list_projects to see them.`);
        let ticket = await api.command('createTicket', {
          requestId: randomUUID(),
          projectId,
          title: args.title,
          ...(args.description ? { description: args.description } : {}),
          ...(args.status ? { status: statusName(state, projectId, args.status) } : {}),
          ...(args.priority ? { priority: args.priority } : {}),
          ...(args.workType ? { workType: workTypeId(state, projectId, args.workType) } : {}),
          ...(parent ? { parentId: parent.id } : {}),
        });
        if (args.assignee !== undefined)
          ticket = await api.command('updateTicket', {
            taskId: ticket.id,
            revision: ticket.revision,
            patch: { assignee: resolveAssignee(state, args.assignee) },
          });
        return summary(state, ticket);
      },
    },
    {
      name: 'update_ticket',
      title: 'Update a ticket',
      description:
        'Changes a ticket: move it to another status, reassign it, or edit its title, description, priority, type, parent or dates. Only the fields given change.',
      inputSchema: {
        type: 'object',
        properties: {
          ticketId,
          title: { type: 'string', minLength: 1, maxLength: 500 },
          description: { type: 'string' },
          status: { type: 'string', description: 'A board column, e.g. "Done".' },
          priority: { type: 'string', enum: PRIORITIES },
          workType: { type: 'string' },
          assignee,
          parentId: { type: ['integer', 'null'], description: 'null removes the parent.' },
          startDate: { type: ['string', 'null'], description: 'YYYY-MM-DD, or null.' },
          dueDate: { type: ['string', 'null'], description: 'YYYY-MM-DD, or null.' },
        },
        required: ['ticketId'],
        additionalProperties: false,
      },
      annotations: write,
      async run(args) {
        const state = await api.snapshot();
        const ticket = findTicket(state, args.ticketId);
        const patch = {};
        for (const field of [
          'title',
          'description',
          'priority',
          'parentId',
          'startDate',
          'dueDate',
        ])
          if (args[field] !== undefined) patch[field] = args[field];
        if (args.status !== undefined)
          patch.status = statusName(state, ticket.projectId, args.status);
        if (args.workType !== undefined)
          patch.workType = workTypeId(state, ticket.projectId, args.workType);
        if (args.assignee !== undefined) patch.assignee = resolveAssignee(state, args.assignee);
        if (!Object.keys(patch).length)
          throw new ToolInputError('Give at least one field to change.');
        const updated = await api.command('updateTicket', {
          taskId: ticket.id,
          revision: ticket.revision,
          patch,
        });
        return summary(state, updated);
      },
    },
    {
      name: 'add_comment',
      title: 'Comment on a ticket',
      description: 'Adds a comment to a ticket. Markdown; @name mentions a teammate.',
      inputSchema: {
        type: 'object',
        properties: { ticketId, body: { type: 'string', minLength: 1 } },
        required: ['ticketId', 'body'],
        additionalProperties: false,
      },
      annotations: write,
      async run(args) {
        const entry = await api.command('addTicketComment', {
          ticketId: args.ticketId,
          body: args.body,
          requestId: randomUUID(),
        });
        return { ticketId: entry.ticketId, commentId: entry.id, at: entry.at };
      },
    },
  ];
}

function summary(state, ticket) {
  const project = state.projects.find((candidate) => candidate.id === ticket.projectId);
  return {
    id: ticket.id,
    title: ticket.title,
    project: project?.name ?? ticket.projectId,
    projectId: ticket.projectId,
    status: ticket.status,
    priority: ticket.priority,
    type: project?.workTypes?.find((type) => type.id === ticket.workType)?.name ?? ticket.workType,
    assignee: assigneeName(state, ticket.assignee ?? null),
    ...(ticket.sprintId
      ? { sprint: state.sprints?.find((s) => s.id === ticket.sprintId)?.name }
      : {}),
    createdAt: ticket.createdAt,
  };
}

function findTicket(state, id) {
  const ticket = state.tickets.find((candidate) => candidate.id === Number(id));
  if (!ticket) throw new ToolInputError(`No ticket #${id}. Use search_tickets to find it.`);
  return ticket;
}

function onlyProject(state) {
  if (state.projects.length === 1) return state.projects[0].id;
  throw new ToolInputError(
    `Say which project: ${state.projects.map((project) => `${project.name} (${project.id})`).join(', ')}.`,
  );
}

/** A project's statuses are its boards' columns, in board order. */
function statusesFor(state, projectId) {
  const names = state.boards
    .filter((board) => board.projectIds?.includes(projectId))
    .flatMap((board) => board.columns.map((column) => column.value));
  return [...new Set(names)];
}

function statusName(state, projectId, wanted) {
  const statuses = statusesFor(state, projectId);
  const match = statuses.find((status) => same(status, wanted));
  if (match) return match;
  if (!statuses.length) return wanted;
  throw new ToolInputError(
    `No status "${wanted}". This project's statuses: ${statuses.join(', ')}.`,
  );
}

function workTypeId(state, projectId, wanted) {
  const types = state.projects.find((project) => project.id === projectId)?.workTypes ?? [];
  const match = types.find((type) => same(type.id, wanted) || same(type.name, wanted));
  if (match) return match.id;
  throw new ToolInputError(
    `No work type "${wanted}". Types: ${types.map((t) => t.name).join(', ')}.`,
  );
}

function people(state) {
  const byId = new Map();
  if (state.currentUser) byId.set(state.currentUser.id, state.currentUser.displayName);
  for (const member of state.projectMembers ?? []) byId.set(member.userId, member.displayName);
  return byId;
}

function personName(state, id) {
  return id ? (people(state).get(id) ?? id) : undefined;
}

function actorName(state, actor) {
  if (actor.kind === 'system') return 'Convoy';
  return actor.kind === 'user' ? personName(state, actor.id) : actor.id;
}

function assigneeName(state, value) {
  if (!value) return 'Unassigned';
  return value.kind === 'agent' ? `${value.name} (agent)` : personName(state, value.id);
}

function resolveAssignee(state, value) {
  const text = String(value).trim();
  if (!text || same(text, 'unassigned') || same(text, 'none')) return null;
  if (same(text, 'me')) return { kind: 'user', id: state.currentUser.id };
  for (const [id, name] of people(state))
    if (id === text || same(name, text)) return { kind: 'user', id };
  return { kind: 'agent', name: text.replace(/\s*\(agent\)$/i, '') };
}

function sameAssignee(actual, wanted) {
  if (!actual || !wanted) return actual === wanted;
  if (actual.kind !== wanted.kind) return false;
  return actual.kind === 'agent' ? same(actual.name, wanted.name) : actual.id === wanted.id;
}

function same(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}
