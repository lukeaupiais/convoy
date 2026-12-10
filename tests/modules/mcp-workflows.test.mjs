import assert from 'node:assert/strict';
import test from 'node:test';
import { createConvoyMcp } from '../../packages/mcp/src/index.mjs';

function fakeConvoy() {
  const workflow = (version) => ({
    id: 'build',
    name: 'Build and review',
    version,
    organizationId: 'o1',
    nodes: [
      { id: 'code', name: 'Write code' },
      { id: 'review', name: 'Review' },
    ],
  });
  const state = {
    currentUser: { id: 'u1', displayName: 'Luke' },
    projects: [{ id: 'p1', name: 'Convoy', organizationId: 'o1', workTypes: [] }],
    boards: [
      {
        projectIds: ['p1'],
        columns: [{ value: 'Backlog' }, { value: 'In progress' }, { value: 'Done' }],
      },
    ],
    tickets: [
      {
        id: 4,
        projectId: 'p1',
        title: 'Fix login',
        status: 'Backlog',
        assignee: null,
        revision: 2,
      },
    ],
    workflows: [workflow(1), workflow(2), { ...workflow(1), id: 'other', organizationId: 'o2' }],
    defaultWorkflowIds: { projects: { p1: 'build' }, organizations: {} },
    modelRoutes: [{ id: 'route-1', state: 'active', candidates: [{ connectionId: 'c1' }] }],
    providerConnections: [{ id: 'c1', state: 'ready' }],
    models: [],
    workflowRuns: [
      {
        id: 'r1',
        projectId: 'p1',
        workflowId: 'build',
        workflowVersion: 2,
        status: 'running',
        nodeId: 'code',
        activeTicketId: 4,
        startedAt: '2026-12-01',
        updatedAt: '2026-12-03',
        history: [],
      },
      {
        id: 'r2',
        projectId: 'p1',
        workflowId: 'build',
        workflowVersion: 2,
        status: 'waiting_gate',
        nodeId: 'review',
        startedAt: '2026-12-01',
        updatedAt: '2026-12-02',
        sessionId: 'chat-1',
        history: [{ nodeId: 'code', outcome: 'done', at: '2026-12-02', summary: 'Wrote it' }],
      },
    ],
  };
  const calls = [];
  const api = {
    snapshot: async () => state,
    session: async () => ({ events: [], pendingQuestion: 'Ship it?' }),
    async command(action, input) {
      calls.push({ action, input });
      if (action === 'getWorkflowRun')
        return state.workflowRuns.find((run) => run.id === input.workflowRunId);
      if (action === 'updateTicket') return { revision: input.revision + 1 };
      if (action === 'runTicket') return {};
      throw new Error(`unexpected ${action}`);
    },
  };
  return { server: createConvoyMcp(api), calls };
}

const call = (server, name, args) =>
  server
    .handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    .then((response) => response.result);

test('MCP lists the latest workflows a project can run', async () => {
  const { server } = fakeConvoy();
  const { workflows } = (await call(server, 'list_workflows', {})).structuredContent;
  assert.deepEqual(workflows, [
    {
      id: 'build',
      name: 'Build and review',
      version: 2,
      projectId: 'p1',
      default: true,
      steps: ['Write code', 'Review'],
    },
  ]);
});

test('MCP lists runs that need a person first and opens one', async () => {
  const { server } = fakeConvoy();
  const { runs } = (await call(server, 'list_runs', {})).structuredContent;
  assert.deepEqual(
    runs.map((run) => [run.id, run.status, run.step]),
    [
      ['r2', 'Needs you', 'Review'],
      ['r1', 'Working', 'Write code'],
    ],
  );
  assert.deepEqual(
    (await call(server, 'list_runs', { ticketId: 4 })).structuredContent.runs[0].ticket,
    { id: 4, title: 'Fix login' },
  );
  const run = (await call(server, 'get_run', { runId: 'r2' })).structuredContent;
  assert.equal(run.question, 'Ship it?');
  assert.deepEqual(run.steps, [
    { step: 'Write code', outcome: 'done', at: '2026-12-02', summary: 'Wrote it' },
  ]);
});

test('MCP hands a ticket to an agent like assigning one in Convoy', async () => {
  const { server, calls } = fakeConvoy();
  const result = await call(server, 'hand_to_agent', { ticketId: 4, agent: 'Codex' });
  assert.equal(result.isError, false);
  assert.deepEqual(
    calls.map((c) => c.action),
    ['updateTicket', 'updateTicket', 'runTicket'],
  );
  assert.deepEqual(calls[0].input.patch, { assignee: { kind: 'agent', name: 'Codex' } });
  assert.deepEqual(calls[1].input, { taskId: 4, revision: 3, patch: { status: 'In progress' } });
  assert.equal(calls[2].input.revision, 4);
  assert.equal(calls[2].input.workflowVersion, 2);
  assert.equal(calls[2].input.model, 'route-1');
  const wrong = await call(server, 'hand_to_agent', { ticketId: 4, workflow: 'Deploy' });
  assert.match(wrong.content[0].text, /Workflows: Build and review/);
});
