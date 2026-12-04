import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../../apps/daemon/src/modules/work/catalog.mjs';
import { createClickupTasks } from '../../apps/daemon/src/adapters/clickup-tasks.mjs';
import { createLinearTickets } from '../../apps/daemon/src/adapters/linear-tickets.mjs';
import { createTicketSources } from '../../apps/daemon/src/adapters/ticket-sources.mjs';

const status = (name, type, orderindex) => ({ status: name, type, orderindex });
const reply = body => ({ ok: true, json: async () => body });

function clickup() {
  const calls = [];
  const fetcher = async (url) => {
    const u = new URL(url); const path = u.pathname.replace('/api/v2/', '');
    calls.push(`${path}${u.search}`);
    const routes = {
      team: { teams: [{ id: '7', name: 'Acme' }] },
      'team/7/space': { spaces: [{ id: 's1', name: 'Product' }] },
      'space/s1': { id: 's1', name: 'Product' },
      'space/s1/folder': { folders: [{ id: 'f1', name: 'Checkout', lists: [{ id: 'l1', name: 'Sprint 1' }] }] },
      'space/s1/list': { lists: [{ id: 'l2', name: 'Bugs' }] },
      'list/l1': { id: 'l1', statuses: [status('to do', 'open', 0), status('doing', 'custom', 1), status('done', 'closed', 2)] },
      'list/l2': { id: 'l2', statuses: [status('to do', 'open', 0), status('triage', 'custom', 1)] },
    };
    if (path === 'team/7/task') {
      const page = Number(u.searchParams.get('page'));
      const tasks = Array.from({ length: page === 0 ? 100 : 1 }, (_, i) => ({ id: `t${page}-${i}`, name: `Task ${i}`, status: { status: 'to do' } }));
      return reply({ tasks });
    }
    if (routes[path]) return reply(routes[path]);
    throw new Error(`Unexpected ${url}`);
  };
  return { calls, adapter: createTicketSources({ clickup: createClickupTasks({ fetcher }) }) };
}

function catalogFor(adapter) {
  const state = { projects: [{ id: 'alpha', organizationId: 'org', name: 'Alpha', description: '', revision: 1 }], tickets: [], sessions: {} };
  const execution = { legacyTicketSeeds: () => [], reservedTicketIds: () => [], migratedStatus: () => undefined, assertEditable: () => {}, isBusy: () => false, syncTicket: () => {}, projection: () => ({}) };
  return createCatalog({ state, externalTickets: adapter, execution, save: async () => {} });
}

test('the ClickUp picker walks Workspaces, Spaces, Folders and Lists', async () => {
  process.env.CONVOY_CLICKUP_TOKEN_SCOPE = 'pk';
  const remote = clickup(); const catalog = catalogFor(remote.adapter);
  const browse = parent => catalog.command({ action: 'browseTicketSource', organizationId: 'org', provider: 'clickup', credentialEnv: 'CONVOY_CLICKUP_TOKEN_SCOPE', parent });
  const [workspace] = (await browse()).items;
  assert.deepEqual([workspace.kind, workspace.selectable], ['workspace', false]);
  const [space] = (await browse(workspace)).items;
  assert.deepEqual((await browse(space)).items.map(item => `${item.kind}:${item.name}`), ['folder:Checkout', 'list:Bugs']);
  await assert.rejects(catalog.command({ action: 'browseTicketSource', organizationId: 'org', provider: 'clickup', credentialEnv: 'TOKEN' }), /CONVOY_CLICKUP_TOKEN_/);
});

test('a ClickUp Space connection reads every list in it, with all their statuses', async () => {
  process.env.CONVOY_CLICKUP_TOKEN_SCOPE = 'pk';
  const remote = clickup(); const catalog = catalogFor(remote.adapter);
  const save = scope => catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'clickup', name: 'Product', listId: 'l1', workspaceId: '7', credentialEnv: 'CONVOY_CLICKUP_TOKEN_SCOPE', scope });
  const source = await save({ kind: 'space', id: 's1', name: 'Product' });
  assert.deepEqual(source.scope, { kind: 'space', id: 's1', name: 'Product' });
  assert.equal((await catalog.command({ action: 'probeTicketConnection', id: source.id })).sourceName, 'Product');
  const statuses = await remote.adapter.listStatuses(source);
  assert.deepEqual(statuses.map(s => s.name), ['to do', 'doing', 'done', 'triage']);
  const first = await remote.adapter.listIssuesPage(source, 100);
  assert.equal(first.nextCursor, '1');
  assert.ok(remote.calls.some(call => call.startsWith('team/7/task?page=0') && /space_ids(\[\]|%5B%5D)=s1/.test(call)));
  assert.equal((await remote.adapter.listIssuesPage(source, 100, '1')).nextCursor, undefined);
  await assert.rejects(save({ kind: 'list', id: 'l2', name: 'Bugs' }), /where new tasks go/);
  await assert.rejects(save({ kind: 'galaxy', id: 's1', name: 'X' }), /picker/);
});

test('a Linear connection can narrow to one Project in its Team', async () => {
  process.env.CONVOY_LINEAR_TOKEN_SCOPE = 'lin';
  const team = '11111111-1111-1111-1111-111111111111'; const project = '22222222-2222-2222-2222-222222222222';
  const queries = [];
  const fetcher = async (_url, init) => {
    const { query, variables } = JSON.parse(init.body); queries.push({ query, variables });
    if (query.includes('teams(first')) return reply({ data: { teams: { nodes: [{ id: team, name: 'Core' }] } } });
    if (query.includes('projects(first')) return reply({ data: { team: { projects: { nodes: [{ id: project, name: 'Checkout' }] } } } });
    if (query.includes('issues(first: $first, after: $after, filter')) return reply({ data: { issues: { nodes: [{ id: 'i1', identifier: 'COR-1', url: 'u', title: 'Pay', state: { name: 'Todo' } }], pageInfo: { hasNextPage: false } } } });
    if (query.includes('issueCreate')) return reply({ data: { issueCreate: { success: true, issue: { id: 'i2', identifier: 'COR-2', url: 'u', title: 'New' } } } });
    throw new Error(query);
  };
  const adapter = createTicketSources({ linear: createLinearTickets({ fetcher }) });
  const catalog = catalogFor(adapter);
  const [first] = (await catalog.command({ action: 'browseTicketSource', organizationId: 'org', provider: 'linear', credentialEnv: 'CONVOY_LINEAR_TOKEN_SCOPE' })).items;
  const [checkout] = (await catalog.command({ action: 'browseTicketSource', organizationId: 'org', provider: 'linear', credentialEnv: 'CONVOY_LINEAR_TOKEN_SCOPE', parent: first })).items;
  assert.deepEqual([checkout.kind, checkout.teamId], ['project', team]);
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'linear', name: 'Checkout', teamId: team, credentialEnv: 'CONVOY_LINEAR_TOKEN_SCOPE', scope: { kind: 'project', id: project, name: 'Checkout' } });
  const page = await adapter.listIssuesPage(source, 50);
  assert.equal(page.items[0].remoteKey, 'COR-1');
  assert.equal(queries.at(-1).variables.project, project);
  await adapter.createIssue(source, { title: 'New', description: '' });
  assert.equal(queries.at(-1).variables.input.projectId, project);
});
