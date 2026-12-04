import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../../apps/daemon/src/modules/work/catalog.mjs';
import { createLinearTickets } from '../../apps/daemon/src/adapters/linear-tickets.mjs';
import { createTicketSources } from '../../apps/daemon/src/adapters/ticket-sources.mjs';
import { matchStatuses } from '../../apps/daemon/src/modules/work/source-statuses.mjs';

const env = 'CONVOY_LINEAR_TOKEN_TWO_WAY';
const states = [
  { id: 's1', name: 'Backlog', type: 'backlog', position: 0 },
  { id: 's2', name: 'Todo', type: 'unstarted', position: 1 },
  { id: 's3', name: 'Started', type: 'started', position: 2 },
  { id: 's4', name: 'Done', type: 'completed', position: 3 },
  { id: 's5', name: 'Canceled', type: 'canceled', position: 4 },
];
const columns = ['Backlog', 'Ready', 'In progress', 'In review', 'Done'];

test('Linear states match board columns by name, then by kind, keeping earlier choices', () => {
  const first = matchStatuses(states, columns);
  assert.deepEqual(first.statusMap, { Backlog: 'Backlog', Todo: 'Ready', Started: 'In progress', Done: 'Done', Canceled: 'Done' });
  assert.deepEqual(first.statusTargets, { Backlog: 'Backlog', Ready: 'Todo', 'In progress': 'Started', Done: 'Done' });
  const kept = matchStatuses(states, columns, { statusMap: { ...first.statusMap, Started: 'In review' }, statusTargets: first.statusTargets });
  assert.equal(kept.statusMap.Started, 'In review');
  assert.equal(kept.statusTargets['In review'], 'Started');
});

function linear() {
  const issues = new Map([
    ['i1', { id: 'i1', identifier: 'LIN-1', url: 'https://linear.app/acme/issue/LIN-1', title: 'Checkout', description: '', updatedAt: 'v1', state: states[2], parent: null }],
    ['i2', { id: 'i2', identifier: 'LIN-2', url: 'https://linear.app/acme/issue/LIN-2', title: 'Address form', description: '', updatedAt: 'v1', state: states[1], parent: { id: 'i1' } }],
    ['i3', { id: 'i3', identifier: 'LIN-3', url: 'https://linear.app/acme/issue/LIN-3', title: 'Postcode', description: '', updatedAt: 'v1', state: states[0], parent: { id: 'i2' } }],
  ]);
  const updates = [];
  const fetcher = async (_url, init) => {
    const { query, variables } = JSON.parse(init.body);
    const reply = data => ({ ok: true, json: async () => ({ data }) });
    if (query.includes('states(')) return reply({ team: { states: { nodes: states } } });
    if (query.includes('issueUpdate')) {
      updates.push(variables);
      const issue = issues.get(variables.id);
      Object.assign(issue, { state: states.find(s => s.id === variables.input.stateId), updatedAt: `v${updates.length + 1}` });
      return reply({ issueUpdate: { success: true, issue } });
    }
    if (query.includes('issues(')) return reply({ team: { issues: { nodes: [...issues.values()], pageInfo: { hasNextPage: false } } } });
    throw new Error(`Unexpected query ${query}`);
  };
  return { issues, updates, adapter: createTicketSources({ linear: createLinearTickets({ fetcher }) }) };
}

async function fixture() {
  process.env[env] = 'secret';
  const remote = linear();
  const state = { projects: [{ id: 'alpha', organizationId: 'org', name: 'Alpha', description: '', revision: 1 }], tickets: [], sessions: {} };
  const execution = { legacyTicketSeeds: () => [], reservedTicketIds: () => [], migratedStatus: () => undefined, assertEditable: () => {}, isBusy: () => false, syncTicket: () => {}, projection: () => ({}) };
  const catalog = createCatalog({ state, externalTickets: remote.adapter, execution, save: async () => {} });
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'linear', name: 'Product', teamId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', credentialEnv: env });
  const board = await catalog.command({ action: 'saveBoard', name: 'Alpha', projectIds: ['alpha'], columns: columns.map((name, i) => ({ id: `c${i}`, name, value: name })) });
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Product', workType: 'task' });
  await catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  const byKey = key => state.tickets.find(t => t.externalLinks[0].remoteKey === key);
  return { ...remote, state, catalog, source, board, binding, byKey };
}

test('Linear issues come in with their state and their sub-issue tree', async () => {
  const f = await fixture();
  assert.deepEqual(['LIN-1', 'LIN-2', 'LIN-3'].map(key => f.byKey(key).status), ['In progress', 'Ready', 'Backlog']);
  assert.equal(f.byKey('LIN-2').parentId, f.byKey('LIN-1').id);
  assert.equal(f.byKey('LIN-3').parentId, f.byKey('LIN-2').id);
  assert.equal(f.byKey('LIN-1').parentId, undefined);
  f.issues.get('i3').parent = null; f.issues.get('i3').updatedAt = 'v9';
  await f.catalog.command({ action: 'syncTicketImportBinding', id: f.binding.id });
  assert.equal(f.byKey('LIN-3').parentId, undefined);
});

test('a board move changes the Linear state, and a Linear change moves the card', async () => {
  const f = await fixture();
  const t = f.byKey('LIN-2');
  await f.catalog.command({ action: 'setBoardPlacement', boardId: f.board.id, ticketId: t.id, revision: t.revision, placement: { columnId: 'c2' } });
  assert.deepEqual(f.updates, [{ id: 'i2', input: { stateId: 's3' } }]);
  assert.equal(t.status, 'In progress');
  f.issues.get('i2').state = states[3]; f.issues.get('i2').updatedAt = 'v10';
  await f.catalog.command({ action: 'syncTicketImportBinding', id: f.binding.id });
  assert.equal(t.status, 'Done');
  assert.equal(f.state.workFacts.filter(fact => fact.event === 'ticket_moved' && fact.payload?.ticketId === t.id).length >= 1, true);
  await assert.rejects(f.catalog.command({ action: 'setBoardPlacement', boardId: f.board.id, ticketId: t.id, revision: t.revision, placement: { columnId: 'c3' } }), /no status matched to In review/);
  assert.equal(f.updates.length, 1);
});
