import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FIX_ATTEMPTS, autoMergeStep, createPullRequests, linkedTicketId } from '../../apps/daemon/src/modules/work/pull-requests.mjs';

const pull = (number, overrides = {}) => ({
  repository: 'acme/app',
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  title: `Change ${number}`,
  author: { login: 'sam' },
  branch: `sam/change-${number}`,
  base: 'main',
  state: 'open',
  draft: false,
  headSha: `sha-${number}`,
  requestedReviewers: [],
  updatedAt: '2026-12-01T10:00:00Z',
  ...overrides,
});

function setup(listed) {
  const state = {
    projects: [{ id: 'p1', organizationId: 'personal' }, { id: 'p2', organizationId: 'other' }],
    tickets: [{ id: 16, projectId: 'p1' }, { id: 17, projectId: 'p2' }, { id: 18, projectId: 'p1' }],
  };
  const calls = [];
  const github = {
    async viewer() { return 'luke'; },
    async listPullRequests() { return listed; },
    async getPullRequest(_c, repository, number) {
      calls.push(['get', number]);
      const found = listed.find((value) => value.number === number) ?? pull(number);
      return { ...found, repository, checks: [{ name: 'test', state: 'passed' }], reviews: [] };
    },
    async pullRequestDiff() { return 'diff --git a/x b/x\n'; },
    async reviewPullRequest(_c, _r, _n, input) {
      calls.push(['review', input]);
      return { login: 'luke', state: input.decision === 'approve' ? 'approved' : 'changes_requested', sha: input.headSha };
    },
    async probe() { return { login: 'luke', repositoryCount: 1 }; },
    async mergePullRequest(_c, _r, number, sha) {
      calls.push(['merge', number, sha]);
      const found = listed.find((value) => value.number === number);
      if (found) found.state = 'merged';
      return { sha: 'm1' };
    },
    async checkLog(_c, _r, id) { return `log ${id}`; },
  };
  let saves = 0;
  const pulls = createPullRequests({ state, save: async () => { saves += 1; }, github, now: () => new Date('2026-12-01T12:00:00Z') });
  return { state, pulls, calls, saves: () => saves };
}

const connection = { action: 'saveGithubConnection', organizationId: 'personal', name: 'Acme', repositories: ['acme/app'], credentialEnv: 'CONVOY_GITHUB_TOKEN_ACME' };

test('connections validate the credential variable and repositories', async () => {
  const { pulls } = setup([]);
  await assert.rejects(pulls.command({ ...connection, credentialEnv: 'GITHUB_TOKEN' }), /CONVOY_GITHUB_TOKEN_/);
  await assert.rejects(pulls.command({ ...connection, repositories: ['acme'] }), /owner\/name/);
  await assert.rejects(pulls.command({ ...connection, repositories: [] }), /between 1 and 50/);
  const saved = await pulls.command({ ...connection, repositories: ['acme/app', 'acme/app'] });
  assert.deepEqual(saved.repositories, ['acme/app']);
  assert.equal(saved.enabled, true);
  await assert.rejects(pulls.command({ ...connection, id: saved.id, revision: 0 }), /changed somewhere else/);
});

test('sync links pull requests by ticket ID within the organization only', async () => {
  const { state, pulls } = setup([
    pull(1, { branch: 'sam/cvy-16-login' }),
    pull(2, { title: 'CVY-17 other org' }),
    pull(3),
    pull(4, { title: 'CVY-18 done', state: 'merged' }),
  ]);
  const saved = await pulls.command(connection);
  await pulls.command({ action: 'syncGithubConnection', id: saved.id });
  assert.deepEqual(state.pullRequests.map((value) => [value.number, value.ticketId, value.linkedBy]), [[1, 16, 'id'], [4, 18, 'id']]);
  assert.deepEqual(state.pullRequests[0].checks, [{ name: 'test', state: 'passed' }]);
  assert.equal(state.githubConnections[0].lastSyncedAt, '2026-12-01T12:00:00.000Z');
  assert.equal(state.githubConnections[0].login, 'luke');
});

test('a hand link keeps its ticket and reviews post to GitHub', async () => {
  const { state, pulls, calls } = setup([pull(9, { title: 'CVY-18 rename' })]);
  const saved = await pulls.command(connection);
  await assert.rejects(pulls.command({ action: 'linkPullRequest', connectionId: saved.id, ticketId: 17, repository: 'acme/app', number: 9 }), /Ticket not found/);
  await assert.rejects(pulls.command({ action: 'linkPullRequest', connectionId: saved.id, ticketId: 16, repository: 'acme/other', number: 9 }), /not on this GitHub connection/);
  const linked = await pulls.command({ action: 'linkPullRequest', connectionId: saved.id, ticketId: 16, repository: 'acme/app', number: 9 });
  await pulls.command({ action: 'syncGithubConnection', id: saved.id });
  assert.equal(state.pullRequests.length, 1);
  assert.equal(state.pullRequests[0].ticketId, 16);
  const diff = await pulls.command({ action: 'pullRequestDiff', id: linked.id });
  assert.equal(diff.headSha, 'sha-9');
  const reviewed = await pulls.command({ action: 'reviewPullRequest', id: linked.id, decision: 'approve', headSha: 'sha-9' });
  assert.deepEqual(reviewed.reviews, [{ login: 'luke', state: 'approved', sha: 'sha-9' }]);
  assert.deepEqual(calls.at(-1), ['review', { decision: 'approve', body: undefined, headSha: 'sha-9' }]);
  await assert.rejects(pulls.command({ action: 'deleteGithubConnection', id: saved.id, revision: saved.revision }), /linked pull requests/);
  await pulls.command({ action: 'unlinkPullRequest', id: linked.id });
  assert.equal(state.pullRequests.length, 0);
});

test('a failed sync is recorded on the connection and polling waits five minutes', async () => {
  const { state, pulls } = setup([]);
  const saved = await pulls.command(connection);
  let now = new Date('2026-12-01T12:00:00Z');
  const failing = createPullRequests({
    state,
    save: async () => {},
    now: () => now,
    github: { async viewer() { throw new Error('GitHub rejected the credential.'); } },
  });
  await failing.poll();
  assert.equal(state.githubConnections[0].lastError, 'GitHub rejected the credential.');
  state.githubConnections[0].lastError = 'unchanged';
  now = new Date('2026-12-01T12:04:00Z');
  await failing.poll();
  assert.equal(state.githubConnections[0].lastError, 'unchanged');
  assert.equal(saved.id, state.githubConnections[0].id);
});

test('linked ticket comes from a CVY ID in the branch, then the title', () => {
  assert.equal(linkedTicketId({ branch: 'sam/cvy-16-login', title: 'Fix CVY-3' }), 16);
  assert.equal(linkedTicketId({ branch: 'fix-login', title: 'CVY-3: Fix login' }), 3);
  assert.equal(linkedTicketId({ branch: 'xcvy-16', title: 'No ticket' }), undefined);
  assert.equal(linkedTicketId({ branch: 'cvy-16a', title: '' }), 16);
  assert.equal(linkedTicketId({ branch: 'cvy-160', title: '' }), 160);
});

test('Fix CI and merge is turned on by a person, survives syncs and merges at the passed head', async () => {
  const { state, pulls, calls } = setup([pull(9, { title: 'CVY-16 retry' })]);
  const saved = await pulls.command(connection);
  await pulls.command({ action: 'syncGithubConnection', id: saved.id });
  const [value] = state.pullRequests;
  await assert.rejects(pulls.command({ action: 'setAutoMerge', id: value.id, on: true }), /Sign in/);
  const principal = { kind: 'user', userId: 'luke' };
  await assert.rejects(pulls.command({ action: 'setAutoMerge', id: value.id, on: true }, { principal }), /Choose the model/);
  await pulls.command({ action: 'setAutoMerge', id: value.id, on: true, model: 'm1' }, { principal });
  assert.deepEqual(value.autoMerge, { status: 'watching', since: '2026-12-01T12:00:00.000Z', principal, model: 'm1', attempts: [] });
  assert.deepEqual(pulls.watched(), [value]);
  await pulls.command({ action: 'syncGithubConnection', id: saved.id });
  assert.equal(value.autoMerge.status, 'watching');
  assert.deepEqual(await pulls.checkLogs(value, [{ id: 4, name: 'test' }, { name: 'lint' }]), [
    { name: 'test', log: 'log 4' },
    { name: 'lint', log: 'GitHub gave no log for this check.' },
  ]);
  await pulls.merge(value);
  assert.deepEqual(calls.find((call) => call[0] === 'merge'), ['merge', 9, 'sha-9']);
  assert.equal(value.state, 'merged');
  value.autoMerge.status = 'fixing';
  value.autoMerge.sessionId = 's1';
  const off = await pulls.command({ action: 'setAutoMerge', id: value.id, on: false });
  assert.equal(off.stoppedSessionId, 's1');
  assert.equal(value.autoMerge, undefined);
  await assert.rejects(pulls.command({ action: 'setAutoMerge', id: value.id, on: true, model: 'm1' }, { principal }), /Only an open/);
});

test('the next step merges, fixes a new head, waits, or stops', () => {
  const watch = (overrides = {}) => ({ status: 'watching', attempts: [], ...overrides });
  const at = (checks, overrides = {}) => autoMergeStep({ ...pull(1), reviews: [], checks, autoMerge: watch(), ...overrides });
  const passed = { name: 'test', state: 'passed' };
  const failed = { id: 3, name: 'lint', state: 'failed' };
  assert.equal(at([passed]).kind, 'merge');
  assert.equal(at([passed, { name: 'e2e', state: 'skipped' }]).kind, 'merge');
  assert.equal(at([]).kind, 'wait');
  assert.equal(at([passed, { name: 'e2e', state: 'pending' }]).kind, 'wait');
  assert.match(at([passed], { draft: true }).message, /draft/);
  assert.deepEqual(at([passed, failed]), { kind: 'fix', checks: [failed] });
  assert.match(at([failed], { autoMerge: watch({ attempts: [{ sha: 'sha-1' }] }) }).message, /after 1 fix\./);
  const many = Array.from({ length: MAX_FIX_ATTEMPTS }, (_, index) => ({ sha: `old-${index}` }));
  assert.match(at([failed], { autoMerge: watch({ attempts: many }) }).message, /after 3 fixes/);
  assert.equal(at([failed], { autoMerge: watch({ status: 'fixing' }) }).kind, 'wait');
  assert.equal(at([passed], { state: 'merged' }).kind, 'merged');
  assert.match(at([passed], { state: 'closed' }).message, /closed/);
  assert.match(at([passed], { reviews: [{ login: 'kim', state: 'changes_requested' }] }).message, /requested changes/);
  assert.equal(at([passed], { reviews: [{ login: 'kim', state: 'changes_requested' }, { login: 'kim', state: 'approved' }] }).kind, 'merge');
  assert.equal(at([passed], { autoMerge: watch({ status: 'stopped' }) }).kind, 'none');
  assert.equal(at([passed], { autoMerge: undefined }).kind, 'none');
});
