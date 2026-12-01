import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGithubPullRequests, linkedTicketId } from '../../apps/daemon/src/adapters/github-pull-requests.mjs';

const env = 'CONVOY_GITHUB_TOKEN_ADAPTER_TEST';
const connection = { credentialEnv: env, repositories: ['acme/app'] };

function withToken(run) {
  return async () => {
    const previous = process.env[env];
    process.env[env] = 'fixture-secret';
    try {
      await run();
    } finally {
      if (previous === undefined) delete process.env[env]; else process.env[env] = previous;
    }
  };
}

const pull = (overrides = {}) => ({
  number: 42,
  html_url: 'https://github.com/acme/app/pull/42',
  title: 'Fix login',
  user: { login: 'sam' },
  head: { ref: 'sam/cvy-16-login', sha: 'abc123' },
  base: { ref: 'main' },
  state: 'open',
  merged_at: null,
  draft: false,
  requested_reviewers: [{ login: 'luke' }],
  updated_at: '2026-12-01T10:00:00Z',
  ...overrides,
});

function fake(routes) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    const path = url.replace('https://api.github.com', '');
    const key = `${init.method} ${path}`;
    const value = routes[key];
    if (value === undefined) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => value, text: async () => value };
  };
  return { calls, fetcher };
}

test('linked ticket comes from a CVY ID in the branch, then the title', () => {
  assert.equal(linkedTicketId({ branch: 'sam/cvy-16-login', title: 'Fix CVY-3' }), 16);
  assert.equal(linkedTicketId({ branch: 'fix-login', title: 'CVY-3: Fix login' }), 3);
  assert.equal(linkedTicketId({ branch: 'xcvy-16', title: 'No ticket' }), undefined);
  assert.equal(linkedTicketId({ branch: 'cvy-16a', title: '' }), 16);
  assert.equal(linkedTicketId({ branch: 'cvy-160', title: '' }), 160);
});

test('pull requests are listed with the token and normalized', withToken(async () => {
  const { calls, fetcher } = fake({
    'GET /repos/acme/app/pulls?state=all&sort=updated&direction=desc&per_page=50': [pull(), pull({ number: 7, state: 'closed', merged_at: '2026-11-30T00:00:00Z' })],
  });
  const github = createGithubPullRequests({ fetcher });
  const pulls = await github.listPullRequests(connection, 'acme/app');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer fixture-secret');
  assert.deepEqual(pulls.map((p) => [p.number, p.state]), [[42, 'open'], [7, 'merged']]);
  assert.deepEqual(pulls[0].requestedReviewers, ['luke']);
  assert.equal(pulls[0].branch, 'sam/cvy-16-login');
  await assert.rejects(github.listPullRequests(connection, 'not a repo'), /owner\/name/);
}));

test('pull request details include reviews and checks for the head', withToken(async () => {
  const { fetcher } = fake({
    'GET /repos/acme/app/pulls/42': pull(),
    'GET /repos/acme/app/pulls/42/reviews?per_page=100': [
      { user: { login: 'kim' }, state: 'CHANGES_REQUESTED', commit_id: 'old' },
      { user: { login: 'luke' }, state: 'PENDING', commit_id: 'abc123' },
    ],
    'GET /repos/acme/app/commits/abc123/check-runs?per_page=100': { check_runs: [
      { name: 'test', status: 'completed', conclusion: 'success', html_url: 'u1' },
      { name: 'lint', status: 'completed', conclusion: 'failure' },
      { name: 'e2e', status: 'in_progress', conclusion: null },
    ] },
  });
  const details = await createGithubPullRequests({ fetcher }).getPullRequest(connection, 'acme/app', 42);
  assert.deepEqual(details.reviews, [{ login: 'kim', state: 'changes_requested', sha: 'old' }]);
  assert.deepEqual(details.checks.map((c) => c.state), ['passed', 'failed', 'pending']);
}));

test('diff is requested as a unified diff', withToken(async () => {
  const { calls, fetcher } = fake({ 'GET /repos/acme/app/pulls/42': 'diff --git a/x b/x\n' });
  const diff = await createGithubPullRequests({ fetcher }).pullRequestDiff(connection, 'acme/app', 42);
  assert.equal(diff, 'diff --git a/x b/x\n');
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github.diff');
}));

test('reviews post against the seen head and refuse a moved head', withToken(async () => {
  const { calls, fetcher } = fake({
    'GET /repos/acme/app/pulls/42': pull(),
    'POST /repos/acme/app/pulls/42/reviews': { user: { login: 'luke' }, state: 'CHANGES_REQUESTED', commit_id: 'abc123' },
  });
  const github = createGithubPullRequests({ fetcher });
  const review = await github.reviewPullRequest(connection, 'acme/app', 42, { decision: 'requestChanges', body: ' Rename it ', headSha: 'abc123' });
  assert.equal(review.state, 'changes_requested');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { commit_id: 'abc123', event: 'REQUEST_CHANGES', body: 'Rename it' });
  await assert.rejects(github.reviewPullRequest(connection, 'acme/app', 42, { decision: 'approve', headSha: 'old' }), /changed since you opened it/);
  await assert.rejects(github.reviewPullRequest(connection, 'acme/app', 42, { decision: 'requestChanges', body: ' ', headSha: 'abc123' }), /what should change/);
}));

test('a missing credential is reported before any request', async () => {
  const github = createGithubPullRequests({ fetcher: async () => assert.fail('no request expected') });
  assert.throws(() => github.assertReady({ credentialEnv: 'CONVOY_GITHUB_TOKEN_MISSING', repositories: [] }), /unavailable/);
});
