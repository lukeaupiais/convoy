import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../../apps/daemon/src/modules/work/catalog.mjs';
import { createGithubIssues } from '../../apps/daemon/src/adapters/github-issues.mjs';
import { createTicketSources } from '../../apps/daemon/src/adapters/ticket-sources.mjs';

const env = 'CONVOY_GITHUB_TOKEN_TEST';
const repository = 'acme/shop';
const issue = (number, title, parent = null, state = 'OPEN') => ({ number, title, body: '', state, stateReason: null,
  url: `https://github.com/${repository}/issues/${number}`, updatedAt: '1',
  parent: parent && { number: parent, repository: { nameWithOwner: repository } } });

function github() {
  const issues = new Map([[1, issue(1, 'Guest checkout')], [2, issue(2, 'Address form', 1)], [3, issue(3, 'Old bug', null, 'CLOSED')]]);
  const pages = [[1], [2, 3]];
  const calls = [];
  const fetcher = async (url, init) => {
    const body = init.body && JSON.parse(init.body);
    calls.push({ url, method: init.method, body, auth: init.headers.Authorization });
    const reply = value => ({ ok: true, status: 200, json: async () => value });
    const path = new URL(url).pathname;
    if (path === `/repos/${repository}`) return reply({ full_name: repository, has_issues: true, open_issues_count: 2 });
    if (path === '/graphql') {
      const page = body.variables.after ? Number(body.variables.after) : 0;
      return reply({ data: { repository: { issues: { nodes: pages[page].map(n => issues.get(n)),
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

async function fixture() {
  process.env[env] = 'ghp_secret';
  const remote = github();
  const state = { projects: [{ id: 'alpha', organizationId: 'org', name: 'Alpha', description: '', revision: 1 }], tickets: [], sessions: {} };
  const execution = { legacyTicketSeeds: () => [], reservedTicketIds: () => [], migratedStatus: () => undefined, assertEditable: () => {}, isBusy: () => false, syncTicket: () => {}, projection: () => ({}) };
  const catalog = createCatalog({ state, externalTickets: remote.adapter, execution, save: async () => {} });
  const source = await catalog.command({ action: 'saveTicketConnection', organizationId: 'org', provider: 'github-issues', name: 'Shop', repository, credentialEnv: env });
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
