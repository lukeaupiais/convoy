import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../../apps/daemon/src/modules/work/catalog.mjs';
import { createClickupTasks } from '../../apps/daemon/src/adapters/clickup-tasks.mjs';
import { createTicketSources } from '../../apps/daemon/src/adapters/ticket-sources.mjs';

const env = 'CONVOY_CLICKUP_TOKEN_TEST';
const statuses = [
  { status: 'to do', type: 'open', orderindex: 0 },
  { status: 'in progress', type: 'custom', orderindex: 1 },
  { status: 'qa', type: 'custom', orderindex: 2 },
  { status: 'complete', type: 'closed', orderindex: 3 },
];
const task = (id, name, status, parent = null) =>
  ({ id, name, description: '', url: `https://app.clickup.com/t/${id}`, date_updated: '1', status: statuses.find(s => s.status === status), parent });

function clickup() {
  const tasks = new Map([['a', task('a', 'Guest checkout', 'in progress')], ['b', task('b', 'Address form', 'to do', 'a')]]);
  const pages = [[...tasks.values()].slice(0, 1), [...tasks.values()].slice(1)];
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body), auth: init.headers.Authorization });
    const reply = body => ({ ok: true, json: async () => body });
    const path = new URL(url).pathname.replace('/api/v2/', '');
    if (path === 'list/901') return reply({ id: '901', name: 'Sprint backlog', statuses });
    if (path === 'list/901/task') {
      const page = Number(new URL(url).searchParams.get('page'));
      return reply({ tasks: pages[page].map(t => tasks.get(t.id)), last_page: page === 1 });
    }
    if (path.startsWith('task/') && init.method === 'PUT') {
      const current = tasks.get(path.slice(5));
      current.status = statuses.find(s => s.status === JSON.parse(init.body).status);
      current.date_updated = String(calls.length);
      return reply(current);
    }
    throw new Error(`Unexpected ${init.method} ${url}`);
  };
  return { tasks, calls, adapter: createTicketSources({ clickup: createClickupTasks({ fetcher }) }) };
}

async function fixture() {
  process.env[env] = 'pk_secret';
  const remote = clickup();
  const state = { projects: [{ id: 'alpha', organizationId: 'org', name: 'Alpha', description: '', revision: 1 }], tickets: [], sessions: {} };
  const execution = { legacyTicketSeeds: () => [], reservedTicketIds: () => [], migratedStatus: () => undefined, assertEditable: () => {}, isBusy: () => false, syncTicket: () => {}, projection: () => ({}) };
  const catalog = createCatalog({ state, externalTickets: remote.adapter, execution, save: async () => {} });
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'clickup', name: 'Engineering', listId: '901', credentialEnv: env });
  const board = await catalog.command({ action: 'saveBoard', name: 'Alpha', projectIds: ['alpha'], columns: ['Backlog', 'In progress', 'In review', 'Done'].map((name, i) => ({ id: `c${i}`, name, value: name })) });
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Sprint backlog', workType: 'task' });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  const byTitle = title => state.tickets.find(t => t.title === title);
  return { ...remote, state, catalog, source, board, binding, byTitle };
}

test('ClickUp connections check their list and token variable', async () => {
  const f = await fixture();
  assert.equal(f.source.capabilities.statusWrite, true);
  assert.equal(f.calls[0].auth, 'pk_secret');
  await assert.rejects(f.catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'clickup', name: 'X', listId: '../x', credentialEnv: env }), /list ID/);
  await assert.rejects(f.catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'clickup', name: 'X', listId: '902', credentialEnv: 'TOKEN' }), /CONVOY_CLICKUP_TOKEN_/);
});

test('ClickUp tasks come in across pages with statuses matched and sub-tasks under their parent', async () => {
  const f = await fixture();
  assert.deepEqual(f.source.statusMap, { 'to do': 'Backlog', 'in progress': 'In progress', qa: 'In progress', complete: 'Done' });
  assert.equal(f.source.statusTargets['In progress'], 'in progress');
  assert.equal(f.byTitle('Guest checkout').status, 'In progress');
  assert.equal(f.byTitle('Address form').status, 'Backlog');
  assert.equal(f.byTitle('Address form').parentId, f.byTitle('Guest checkout').id);
  assert.equal(f.calls.filter(c => c.url.includes('/task?')).every(c => c.url.includes('subtasks=true') && c.url.includes('include_closed=true')), true);
});

test('moving a ClickUp card sets the matched ClickUp status', async () => {
  const f = await fixture();
  const t = f.byTitle('Address form');
  await f.catalog.command({ action: 'setBoardPlacement', boardId: f.board.id, ticketId: t.id, revision: t.revision, placement: { columnId: 'c3' } });
  const put = f.calls.find(c => c.method === 'PUT');
  assert.deepEqual([put.url.endsWith('/task/b'), put.body], [true, { status: 'complete' }]);
  assert.equal(t.status, 'Done');
});

test('ClickUp task types map to work types by name, and Lists can become Epics', async () => {
  const f = await fixture();
  assert.deepEqual(f.source.typeMap, { 0: 'task', 1: 'milestone' });
  assert.deepEqual(f.source.levelMap, { folder: '', list: '' });
  Object.assign(f.tasks.get('a'), { custom_item_id: 1, list: { id: '901', name: 'Sprint backlog' }, team_id: '7', date_updated: '5' });
  f.source.levelMap.list = 'epic';
  await f.catalog.command({ action: 'syncTicketImportBinding', id: f.binding.id });
  // A Milestone is top level, so the list's Epic holds nothing here; the sub-task keeps its parent.
  assert.equal(f.byTitle('Guest checkout').workType, 'milestone');
  assert.equal(f.byTitle('Guest checkout').parentId, undefined);
  assert.equal(f.byTitle('Sprint backlog').workType, 'epic');
  assert.equal(f.byTitle('Address form').parentId, f.byTitle('Guest checkout').id);
  f.tasks.get('a').custom_item_id = 0; f.tasks.get('a').date_updated = '6';
  await f.catalog.command({ action: 'syncTicketImportBinding', id: f.binding.id });
  assert.equal(f.byTitle('Guest checkout').parentId, f.byTitle('Sprint backlog').id);
});
