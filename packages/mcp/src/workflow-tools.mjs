import { randomUUID } from 'node:crypto';
import { ToolInputError } from './protocol.mjs';

const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const failed = ['failed', 'interrupted', 'awaiting_submission'];
const waiting = ['waiting_gate', 'waiting_approval', 'waiting_question', 'awaiting_continue'];
const AGENTS = ['Claude Code', 'Codex', 'OpenCode', 'Pi'];

/** Workflow and run tools over the same two ports as the ticket tools. */
export function workflowTools(api) {
  return [
    {
      name: 'list_workflows',
      title: 'List workflows',
      description:
        "Lists the workflows a project's tickets and runs can use, with their steps; the project's default is marked.",
      inputSchema: {
        type: 'object',
        properties: { projectId: { type: 'string' } },
        additionalProperties: false,
      },
      annotations: read,
      async run(args) {
        const state = await api.snapshot();
        const projectIds = args.projectId ? [args.projectId] : state.projects.map((p) => p.id);
        return {
          workflows: projectIds.flatMap((projectId) => {
            const defaultId = defaultWorkflowId(state, projectId);
            return projectWorkflows(state, projectId).map((workflow) => ({
              id: workflow.id,
              name: workflow.name,
              version: workflow.version ?? 1,
              projectId,
              default: workflow.id === defaultId || undefined,
              steps: (workflow.nodes ?? []).map((node) => node.name ?? node.id),
            }));
          }),
        };
      },
    },
    {
      name: 'list_runs',
      title: 'List workflow runs',
      description:
        'Lists workflow runs, the ones that need a person first, then the most recently changed. Filter by project, ticket or needsYou.',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          ticketId: { type: 'integer' },
          needsYou: { type: 'boolean', description: 'Only runs waiting on a person.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
        },
        additionalProperties: false,
      },
      annotations: read,
      async run(args) {
        const state = await api.snapshot();
        const runs = (state.workflowRuns ?? [])
          .filter((run) => !args.projectId || run.projectId === args.projectId)
          .filter((run) => args.ticketId === undefined || run.activeTicketId === args.ticketId)
          .map((run) => runSummary(state, run))
          .filter((run) => !args.needsYou || run.status === 'Needs you')
          .sort(
            (a, b) =>
              Number(b.status === 'Needs you') - Number(a.status === 'Needs you') ||
              b.updatedAt.localeCompare(a.updatedAt),
          );
        const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);
        return { total: runs.length, runs: runs.slice(0, limit) };
      },
    },
    {
      name: 'get_run',
      title: 'Open a workflow run',
      description: 'Opens one workflow run: its state, the step it is on and the steps so far.',
      inputSchema: {
        type: 'object',
        properties: { runId: { type: 'string' } },
        required: ['runId'],
        additionalProperties: false,
      },
      annotations: read,
      async run(args) {
        const [state, run] = await Promise.all([
          api.snapshot(),
          api.command('getWorkflowRun', { workflowRunId: args.runId }),
        ]);
        const session = run.sessionId && api.session ? await api.session(run.sessionId) : undefined;
        const failure = session?.events?.findLast((event) => event.type === 'failed')?.message;
        const workflow = workflowFor(state, run);
        const stepName = (id) => workflow?.nodes?.find((node) => node.id === id)?.name ?? id;
        return {
          ...runSummary(state, run),
          ...(failure && runWord(run) === 'Failed' ? { reason: failure } : {}),
          ...(session?.pendingQuestion ? { question: session.pendingQuestion } : {}),
          steps: run.history.slice(-30).map((entry) => ({
            step: stepName(entry.nodeId),
            outcome: entry.outcome,
            at: entry.at,
            summary: entry.summary,
          })),
        };
      },
    },
    {
      name: 'hand_to_agent',
      title: 'Hand a ticket to an agent',
      description:
        "Assigns a ticket to a coding agent and starts its run, as assigning an agent in Convoy does: the ticket moves to In progress and runs the project's default workflow unless another is named.",
      inputSchema: {
        type: 'object',
        properties: {
          ticketId: { type: 'integer', minimum: 1 },
          agent: { type: 'string', enum: AGENTS, default: AGENTS[0] },
          workflow: {
            type: 'string',
            description: 'Workflow name or id; defaults to the project default.',
          },
          model: { type: 'string', description: 'Model id; defaults to the first ready model.' },
        },
        required: ['ticketId'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      async run(args) {
        const state = await api.snapshot();
        const ticket = state.tickets.find((value) => value.id === args.ticketId);
        if (!ticket) throw new ToolInputError(`No ticket #${args.ticketId}.`);
        const workflows = projectWorkflows(state, ticket.projectId);
        const wanted = args.workflow ?? defaultWorkflowId(state, ticket.projectId);
        const workflow =
          workflows.find((value) => value.id === wanted || same(value.name, wanted)) ??
          (args.workflow ? undefined : workflows[0]);
        if (!workflow)
          throw new ToolInputError(
            workflows.length
              ? `No workflow "${args.workflow}". Workflows: ${workflows.map((w) => w.name).join(', ')}.`
              : 'This project has no workflow yet. Set one up in Convoy first.',
          );
        const model = args.model ?? defaultModel(state);
        if (!model) throw new ToolInputError('No model is set up in Convoy yet.');
        const agent = args.agent ?? AGENTS[0];
        let revision = ticket.revision;
        if (ticket.assignee?.kind !== 'agent' || ticket.assignee.name !== agent)
          revision = (
            await api.command('updateTicket', {
              taskId: ticket.id,
              revision,
              patch: { assignee: { kind: 'agent', name: agent } },
            })
          ).revision;
        const board = state.boards.find(
          (value) =>
            value.projectIds?.includes(ticket.projectId) &&
            value.columns.some((column) => column.value === 'In progress'),
        );
        const order = board?.columns.map((column) => column.value) ?? [];
        if (board && order.indexOf(ticket.status) < order.indexOf('In progress'))
          revision = (
            await api.command('updateTicket', {
              taskId: ticket.id,
              revision,
              patch: { status: 'In progress' },
            })
          ).revision;
        await api.command('runTicket', {
          ticketId: ticket.id,
          revision,
          requestId: randomUUID(),
          mode: 'new',
          workflowId: workflow.id,
          workflowVersion: workflow.version ?? 1,
          placement: { mode: 'inherit' },
          model,
        });
        return {
          ticketId: ticket.id,
          agent,
          workflow: workflow.name,
          model,
          message: 'Started. Use list_runs with this ticketId to follow it.',
        };
      },
    },
  ];
}

/** The one word Convoy shows for a run, as on its Runs tab. */
function runWord(run) {
  if (run.status === 'waiting_gate' && run.humanTaskReviewerEligible === false)
    return 'Waiting for review';
  if (failed.includes(run.status)) return 'Failed';
  if (waiting.includes(run.status)) return 'Needs you';
  if (run.status === 'completed') return 'Done';
  if (run.status === 'cancelled') return 'Cancelled';
  if (run.status === 'paused') return 'Paused';
  if (['queued', 'ready', 'waiting_event'].includes(run.status)) return 'Queued';
  return 'Working';
}

function runSummary(state, run) {
  const workflow = workflowFor(state, run);
  const ticket = state.tickets.find((value) => value.id === run.activeTicketId);
  return {
    id: run.id,
    workflow: workflow?.name ?? run.workflowId,
    projectId: run.projectId,
    ...(ticket ? { ticket: { id: ticket.id, title: ticket.title } } : {}),
    status: runWord(run),
    state: run.status,
    step: run.nodeId
      ? (workflow?.nodes?.find((node) => node.id === run.nodeId)?.name ?? run.nodeId)
      : undefined,
    startedAt: run.startedAt,
    updatedAt: run.updatedAt ?? run.startedAt,
  };
}

function workflowFor(state, run) {
  return (
    state.workflows.find(
      (w) => w.id === run.workflowId && (w.version ?? 1) === run.workflowVersion,
    ) ?? state.workflows.find((w) => w.id === run.workflowId)
  );
}

/** The latest version of each workflow the project can run. */
function projectWorkflows(state, projectId) {
  const project = state.projects.find((value) => value.id === projectId);
  const latest = new Map();
  for (const workflow of state.workflows ?? []) {
    if (
      workflow.organizationId !== project?.organizationId ||
      (workflow.projectId && workflow.projectId !== projectId) ||
      (workflow.teamId && workflow.teamId !== project?.teamId)
    )
      continue;
    const previous = latest.get(workflow.id);
    if (!previous || (workflow.version ?? 1) > (previous.version ?? 1))
      latest.set(workflow.id, workflow);
  }
  return [...latest.values()];
}

function defaultWorkflowId(state, projectId) {
  const project = state.projects.find((value) => value.id === projectId);
  return (
    state.defaultWorkflowIds?.projects?.[projectId] ??
    state.defaultWorkflowIds?.organizations?.[project?.organizationId ?? '']
  );
}

/** The first model that can run now: an active coding route, else a subscription model. */
function defaultModel(state) {
  const ready = (route) =>
    route.candidates.some(
      (candidate) =>
        state.providerConnections?.find((c) => c.id === candidate.connectionId)?.state === 'ready',
    );
  const routes = (state.modelRoutes ?? []).filter(
    (route) =>
      route.state === 'active' && (!route.purposes?.length || route.purposes.includes('coding')),
  );
  const route = routes.find(ready);
  if (route) return route.id;
  if (state.auth?.connected && state.models?.length) return state.models[0].id;
  return routes[0]?.id ?? state.models?.[0]?.id;
}

function same(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}
