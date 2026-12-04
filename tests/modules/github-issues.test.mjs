import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../../apps/daemon/src/modules/work/catalog.mjs';
import { createGithubIssues } from '../../apps/daemon/src/adapters/github-issues.mjs';
import { createTicketSources } from '../../apps/daemon/src/adapters/ticket-sources.mjs';

const env = 'CONVOY_GITHUB_TOKEN_TEST';
const repository = 'acme/shop';
const project = 'https://github.com/orgs/acme/projects/4';
const options = ['Todo', 'In progress', 'In review', 'Done'].map((name, i) => ({ id: `o${i}`, name }));
const issue = (number, title, parent = null, state = 'OPEN') => ({ id: `I_${number}`, number, title, body: '', state, stateReason: null, projectItems: { nodes: [] },
  url: `https://github.com/${repository}/issues/${number}`, updatedAt: '1',
  parent: parent && { number: parent, repository: { nameWithOwner: repository } } });

function github(withProject) {
  const issues = new Map([[1, issue(1, 'Guest checkout')], [2, issue(2, 'Address form', 1)], [3, issue(3, 'Old bug', null, 'CLOSED')]]);
  if (withProject) for (const n of [1, 2]) issues.get(n).projectItems.nodes.push({ id: `item-${n}`, project: { url: project }, status: { name: 'Todo' } });
  const pages = [[1], [2, 3]];
  const calls = [];
  const fetcher = async (url, init) => {
    const body = init.body && JSON.parse(init.body);
    calls.push({ url, method: init.method, body, auth: init.headers.Authorization });
    const reply = value => ({ ok: true, status: 200, json: async () => value });
    const path = new URL(url).pathname;
    if (path === `/repos/${repository}`) return reply({ full_name: repository, has_issues: true, open_issues_count: 2 });
    if (path === '/graphql' && body.query.includes('projectV2(number')) {
      assert.equal(body.variables.number, 4);
      return reply({ data: { repository: { owner: { projectV2: { id: 'P', field: { id: 'F', options } } } } } });
    }
    if (path === '/graphql' && body.query.includes('addProjectV2ItemById')) {
      const current = [...issues.values()].find(value => value.id === body.variables.content);
      current.projectItems.nodes.push({ id: `item-${current.number}`, project: { url: project }, status: null });
      return reply({ data: { addProjectV2ItemById: { item: { id: `item-${current.number}` } } } });
    }
    if (path === '/graphql' && body.query.includes('updateProjectV2ItemFieldValue')) {
      const current = [...issues.values()].find(value => value.projectItems.nodes.some(node => node.id === body.variables.item));
      current.projectItems.nodes[0].status = { name: options.find(option => option.id === body.variables.option).name };
      current.updatedAt = String(calls.length);
      return reply({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: body.variables.item } } } });
    }
    const strip = value => withProject ? value : (({ projectItems, ...rest }) => rest)(value);
    if (path === '/graphql' && body.variables.number) return reply({ data: { repository: { issue: strip(issues.get(body.variables.number)) } } });
    if (path === '/graphql') {
      assert.equal(body.query.includes('projectItems'), Boolean(withProject));
      const page = body.variables.after ? Number(body.variables.after) : 0;
      return reply({ data: { repository: { issues: { nodes: pages[page].map(n => strip(issues.get(n))),
        pageInfo: { hasNextPage: page === 0, endCursor: String(page + 1) } } } } });
    }
    const match = path.match(/\/issues\/(\d+)$/);
    if (match && init.method === 'PATCH') {
      const current = issues.get(Number(match[1]));
      if (body.state) Object.assign(current, { state: body.state.toUpperCase(), stateReason: body.state_reason ?? null });
      current.updatedAt = String(calls.length);
      // REST replies use snake_case and the API URL.
      return reply({ number: current.number, title: current.title, body: current.body, state: current.state.toLowerCase(),
        state_reason: current.stateReason, html_url: current.url, url: `https://api.github.com${path}`, updated_at: current.updatedAt });
    }
    throw new Error(`Unexpected ${init.method} ${url}`);
  };
  return { issues, calls, adapter: createTicketSources({ 'github-issues': createGithubIssues({ fetcher }) }) };
}

async function fixture({ projectNumber } = {}) {
  process.env[env] = 'ghp_secret';
  const remote = github(projectNumber);
  const state = { projects: [{ id: 'alpha', organizationId: 'org', name: 'Alpha', description: '', revision: 1 }], tickets: [], sessions: {} };
  const execution = { legacyTicketSeeds: () => [], reservedTicketIds: () => [], migratedStatus: () => undefined, assertEditable: () => {}, isBusy: () => false, syncTicket: () => {}, projection: () => ({}) };
  const catalog = createCatalog({ state, externalTickets: remote.adapter, execution, save: async () => {} });
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'github-issues', name: 'Shop', repository, credentialEnv: env, ...(projectNumber ? { projectNumber } : {}) });
  const board = await catalog.command({ action: 'saveBoard', name: 'Alpha', projectIds: ['alpha'], columns: ['Backlog', 'In progress', 'In review', 'Done'].map((name, i) => ({ id: `c${i}`, name, value: name })) });
  const binding = await catalog.command({ action: 'saveTicketImportBinding', connectionId: source.id, projectId: 'alpha', name: 'Shop issues', workType: 'task' });
  const sync = () => catalog.command({ action: 'syncTicketImportBinding', id: binding.id });
  await sync();
  const byTitle = title => state.tickets.find(t => t.title === title);
  const move = (t, column) => catalog.command({ action: 'setBoardPlacement', boardId: board.id, ticketId: t.id, revision: t.revision, placement: { columnId: column } });
  return { ...remote, state, catalog, source, board, sync, move, byTitle };
}

test('GitHub Issues connections check the repository and reuse the GitHub token variable', async () => {
  const f = await fixture();
  assert.equal(f.source.capabilities.statusWrite, true);
  assert.equal(f.calls[0].auth, 'Bearer ghp_secret');
  await assert.rejects(f.catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'github-issues', name: 'X', repository: 'acme', credentialEnv: env }), /owner\/name/);
  await assert.rejects(f.catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'github-issues', name: 'X', repository, credentialEnv: 'TOKEN' }), /CONVOY_GITHUB_TOKEN_/);
});

test('issues come in across pages, open and closed matched to columns, sub-issues under their parent', async () => {
  const f = await fixture();
  assert.deepEqual(f.source.statusMap, { Open: 'Backlog', Closed: 'Done', 'Closed as not planned': 'Done' });
  assert.deepEqual(['Backlog', 'In progress', 'In review', 'Done'].map(column => f.source.statusTargets[column]), ['Open', 'Open', 'Open', 'Closed']);
  assert.equal(f.byTitle('Guest checkout').status, 'Backlog');
  assert.equal(f.byTitle('Old bug').status, 'Done');
  assert.equal(f.byTitle('Address form').parentId, f.byTitle('Guest checkout').id);
  assert.equal(f.byTitle('Guest checkout').externalLinks[0].remoteKey, 'shop#1');
});

test('moving an open issue between open columns keeps it open, and stays put on the next sync', async () => {
  const f = await fixture();
  const t = f.byTitle('Guest checkout');
  await f.move(t, 'c1');
  assert.equal(t.status, 'In progress');
  assert.deepEqual(f.calls.find(c => c.method === 'PATCH').body, { state: 'open' });
  await f.sync();
  assert.equal(t.status, 'In progress');
});

test('Done closes the issue, and a reopen on GitHub brings the card back', async () => {
  const f = await fixture();
  const t = f.byTitle('Guest checkout');
  await f.move(t, 'c2');
  await f.move(t, 'c3');
  assert.deepEqual(f.calls.filter(c => c.method === 'PATCH').at(-1).body, { state: 'closed', state_reason: 'completed' });
  assert.equal(t.status, 'Done');
  Object.assign(f.issues.get(1), { state: 'OPEN', updatedAt: 'reopened' });
  await f.sync();
  assert.equal(t.status, 'Backlog');
  Object.assign(f.issues.get(1), { state: 'CLOSED', stateReason: 'NOT_PLANNED', updatedAt: 'dropped' });
  await f.sync();
  assert.equal(t.status, 'Done');
});

test('with a Projects board, its Status options match the columns and moves set them', async () => {
  const f = await fixture({ projectNumber: 4 });
  assert.equal(f.source.statusMap['In progress'], 'In progress');
  assert.equal(f.source.statusMap.Done, 'Done');
  assert.equal(f.source.statusTargets.Backlog, undefined);
  assert.equal(f.byTitle('Address form').status, 'Ready');
  assert.equal(f.byTitle('Old bug').externalLinks[0].fieldOwnership.status, undefined);
  const t = f.byTitle('Guest checkout');
  await f.move(t, 'c1');
  assert.equal(t.status, 'In progress');
  assert.equal(f.issues.get(1).projectItems.nodes[0].status.name, 'In progress');
  await f.move(t, 'c3');
  assert.equal(f.issues.get(1).state, 'CLOSED');
  assert.deepEqual(f.calls.filter(c => c.method === 'PATCH').at(-1).body, { state: 'closed', state_reason: 'completed' });
  f.issues.get(1).projectItems.nodes[0].status = { name: 'In review' };
  f.issues.get(1).updatedAt = 'moved on GitHub';
  await f.sync();
  assert.equal(t.status, 'In review');
  await assert.rejects(f.catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'github-issues', name: 'X', repository, credentialEnv: env, projectNumber: -1 }), /project number/);
});
