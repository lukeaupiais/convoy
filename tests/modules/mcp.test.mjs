import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createConvoyMcp, serveStdio } from '../../packages/mcp/src/index.mjs';

function fakeConvoy() {
  const state = {
    currentUser: { id: 'u1', displayName: 'Luke' },
    projectMembers: [{ projectId: 'p1', userId: 'u2', displayName: 'Sam' }],
    projects: [
      {
        id: 'p1',
        name: 'Convoy',
        workTypes: [
          { id: 'task', name: 'Task' },
          { id: 'bug', name: 'Bug' },
        ],
      },
    ],
    boards: [
      {
        projectIds: ['p1'],
        columns: [{ value: 'Backlog' }, { value: 'In progress' }, { value: 'Done' }],
      },
    ],
    tickets: [
      {
        id: 1,
        projectId: 'p1',
        title: 'Fix login',
        description: 'Safari',
        status: 'Backlog',
        priority: 'High',
        workType: 'bug',
        assignee: { kind: 'user', id: 'u1' },
        revision: 3,
      },
      {
        id: 2,
        projectId: 'p1',
        title: 'Docs',
        description: '',
        status: 'Done',
        priority: 'Low',
        workType: 'task',
        assignee: null,
        revision: 1,
        parentId: 1,
      },
    ],
  };
  const calls = [];
  const api = {
    snapshot: async () => state,
    async command(action, input) {
      calls.push({ action, input });
      if (action === 'readTicketActivity')
        return {
          entries: [
            {
              id: 'c1',
              kind: 'comment',
              at: 'now',
              actor: { kind: 'user', id: 'u2' },
              data: { body: 'On it' },
            },
          ],
        };
      if (action === 'createTicket')
        return { id: 3, revision: 1, status: 'Backlog', priority: 'Medium', ...input };
      if (action === 'updateTicket') {
        const ticket = state.tickets.find((t) => t.id === input.taskId) ?? {
          id: input.taskId,
          projectId: 'p1',
        };
        return { ...ticket, ...input.patch, revision: input.revision + 1 };
      }
      if (action === 'addTicketComment') return { id: 'c2', ticketId: input.ticketId, at: 'now' };
      throw new Error(`unexpected ${action}`);
    },
  };
  return { server: createConvoyMcp(api), calls };
}

const call = (server, name, args) =>
  server
    .handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    .then((r) => r.result);

test('MCP answers legacy initialize and modern discovery', async () => {
  const { server } = fakeConvoy();
  const legacy = await server.handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' },
  });
  assert.equal(legacy.result.protocolVersion, '2025-06-18');
  assert.deepEqual(legacy.result.capabilities, {
    tools: { listChanged: false },
    resources: { listChanged: false },
  });
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
  const discover = await server.handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'server/discover',
    params: { _meta: meta },
  });
  assert.equal(discover.result.resultType, 'complete');
  assert.ok(discover.result.supportedVersions.includes('2025-11-25'));
  const listed = await server.handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/list',
    params: { _meta: meta },
  });
  assert.equal(listed.result.resultType, 'complete');
  assert.deepEqual(
    listed.result.tools.map((tool) => tool.name),
    [
      'add_comment',
      'create_ticket',
      'get_run',
      'get_ticket',
      'hand_to_agent',
      'list_projects',
      'list_runs',
      'list_workflows',
      'search_tickets',
      'update_ticket',
    ],
  );
  const old = await server.handle({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/list',
    params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } },
  });
  assert.equal(old.error.code, -32022);
  assert.equal(
    await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    undefined,
  );
  assert.equal((await server.handle({ jsonrpc: '2.0', id: 5, method: 'nope' })).error.code, -32601);
});

test('MCP finds and opens tickets', async () => {
  const { server } = fakeConvoy();
  const mine = await call(server, 'search_tickets', { assignee: 'me' });
  assert.deepEqual(
    mine.structuredContent.tickets.map((t) => t.id),
    [1],
  );
  const text = await call(server, 'search_tickets', { text: 'docs', status: 'done' });
  assert.equal(text.structuredContent.tickets[0].assignee, 'Unassigned');
  const opened = (await call(server, 'get_ticket', { ticketId: 1 })).structuredContent;
  assert.equal(opened.type, 'Bug');
  assert.deepEqual(opened.subTasks, [{ id: 2, title: 'Docs', status: 'Done' }]);
  assert.deepEqual(opened.comments, [{ by: 'Sam', at: 'now', body: 'On it' }]);
  const missing = await call(server, 'get_ticket', { ticketId: 9 });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /No ticket #9/);
});

test("MCP creates, updates and comments with the caller's own commands", async () => {
  const { server, calls } = fakeConvoy();
  const created = await call(server, 'create_ticket', {
    title: 'New',
    status: 'in progress',
    workType: 'Bug',
    assignee: 'Sam',
  });
  assert.equal(created.isError, false);
  assert.equal(calls[0].action, 'createTicket');
  assert.equal(calls[0].input.status, 'In progress');
  assert.equal(calls[0].input.workType, 'bug');
  assert.deepEqual(calls[1].input.patch, { assignee: { kind: 'user', id: 'u2' } });

  await call(server, 'update_ticket', { ticketId: 1, status: 'done', assignee: 'Claude' });
  assert.deepEqual(calls[2].input, {
    taskId: 1,
    revision: 3,
    patch: { status: 'Done', assignee: { kind: 'agent', name: 'Claude' } },
  });
  const bad = await call(server, 'update_ticket', { ticketId: 1, status: 'Shipped' });
  assert.match(bad.content[0].text, /Backlog, In progress, Done/);
  await call(server, 'add_comment', { ticketId: 1, body: 'Hi' });
  assert.equal(calls.at(-1).action, 'addTicketComment');
});

test('get_ticket shows as a card in MCP Apps hosts', async () => {
  const { server } = fakeConvoy();
  const listed = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const uri = listed.result.tools.find((tool) => tool.name === 'get_ticket')._meta.ui.resourceUri;
  assert.equal(uri, 'ui://convoy/ticket.html');
  const resources = await server.handle({ jsonrpc: '2.0', id: 2, method: 'resources/list' });
  assert.deepEqual(
    resources.result.resources.map((resource) => [resource.uri, resource.mimeType, resource.text]),
    [[uri, 'text/html;profile=mcp-app', undefined]],
  );
  const read = await server.handle({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri } });
  assert.match(read.result.contents[0].text, /ui\/notifications\/tool-result/);
  const missing = await server.handle({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'ui://x' } });
  assert.equal(missing.error.code, -32002);
});

test('MCP serves newline-delimited JSON-RPC on stdio', async () => {
  const { server } = fakeConvoy();
  const input = new PassThrough();
  const output = new PassThrough();
  const done = serveStdio(server, { input, output });
  input.end('{"jsonrpc":"2.0","id":7,"method":"ping"}\nnot json\n');
  await done;
  const lines = output
    .read()
    .toString()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    lines.find((line) => line.id === 7),
    { jsonrpc: '2.0', id: 7, result: {} },
  );
  assert.equal(lines.find((line) => line.id === null).error.code, -32700);
});
