import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createApp } from '../../apps/daemon/src/http/app.mjs';

async function start(t, { identitySessions, access } = {}) {
  const calls = [];
  const runtime = {
    snapshot: async (_id, client, principal) => {
      calls.push({ kind: 'snapshot', client, principal });
      return {
        currentUser: { id: 'u1', displayName: 'Luke' },
        projects: [{ id: 'p1', name: 'Convoy', workTypes: [] }],
        boards: [],
        tickets: [
          {
            id: 1,
            projectId: 'p1',
            title: 'Fix login',
            description: '',
            status: 'Backlog',
            revision: 1,
          },
        ],
      };
    },
    command: async (input, principal) => {
      calls.push({ kind: 'command', input, principal });
      return { id: 'c1', ticketId: input.ticketId, at: 'now' };
    },
    close: async () => {},
  };
  const app = createApp({
    runtime,
    auth: { status: async () => ({ connected: false }) },
    identitySessions,
    access: access ?? { host: /^127\.0\.0\.1:\d+$/, origin: /^http:\/\/127\.0\.0\.1:\d+$/ },
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const url = `http://127.0.0.1:${app.address().port}/mcp`;
  const post = (message, headers = {}) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(message),
    });
  return { url, post, calls };
}

test('MCP over HTTP answers JSON-RPC statelessly', async (t) => {
  const { url, post, calls } = await start(t);
  const init = await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25' },
  });
  assert.equal(init.status, 200);
  assert.equal((await init.json()).result.serverInfo.name, 'convoy');
  const note = await post(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { 'Content-Type': 'application/json; charset=utf-8' },
  );
  assert.equal(note.status, 202);
  const found = await (
    await post(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'search_tickets', arguments: { text: 'login' } },
      },
      { 'MCP-Protocol-Version': '2025-11-25' },
    )
  ).json();
  assert.equal(found.result.structuredContent.tickets[0].id, 1);
  await post({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'add_comment', arguments: { ticketId: 1, body: 'Hi' } },
  });
  const command = calls.find((call) => call.kind === 'command');
  assert.equal(command.input.action, 'addTicketComment');
  assert.equal(command.input.client, 'mcp-connector');
  assert.equal(
    (
      await post(
        { jsonrpc: '2.0', id: 4, method: 'tools/list' },
        { 'MCP-Protocol-Version': '1999-01-01' },
      )
    ).status,
    400,
  );
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await post('{', { 'Content-Type': 'text/plain' })).status, 415);
});

test('MCP over HTTP needs a login where the deployment does, and runs as that principal', async (t) => {
  const principal = { kind: 'user', userId: 'u1' };
  const { url, post, calls } = await start(t, {
    access: {
      host: /^127\.0\.0\.1:\d+$/,
      origin: /^http:\/\/127\.0\.0\.1:\d+$/,
      requireAuthentication: true,
    },
    identitySessions: {
      authenticate: async (credential) => {
        if (credential === 'app-token') return { principal, session: { scope: 'mcp:read' } };
        if (credential !== 'good-token') throw new Error('bad');
        return { principal };
      },
    },
  });
  const message = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'list_projects', arguments: {} },
  };
  assert.equal((await post(message)).status, 401);
  assert.equal((await post(message, { Authorization: 'Bearer wrong' })).status, 401);
  const ok = await post(message, { Authorization: 'Bearer good-token' });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0].principal, principal);

  // A token issued to an AI app works on /mcp and nowhere else.
  assert.equal((await post(message, { Authorization: 'Bearer app-token' })).status, 200);
  const api = await fetch(url.replace('/mcp', '/api/runtime'), {
    headers: { Authorization: 'Bearer app-token' },
  });
  assert.equal(api.status, 403);
});
