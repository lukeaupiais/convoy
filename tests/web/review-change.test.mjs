import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const load = async (name) =>
  ts.transpileModule(
    await readFile(
      new URL(`../../apps/web/src/features/review/${name}.ts`, import.meta.url),
      'utf8',
    ),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
const url = (js) => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
const diffModule = url(await load('review-diff'));
const { agentChange, changeSize, pullRequestChange, reviewStates } = await import(
  url((await load('review-change')).replace(/from ['"]\.\/review-diff['"]/, `from '${diffModule}'`))
);

const session = (fields) => ({
  title: 'New chat',
  checks: [],
  events: [],
  workspace: { path: '/w', branch: 'convoy/cvy-16' },
  workflow: null,
  flow: null,
  ...fields,
});

test('an agent workspace reads as a change: title, origin, branch and files', () => {
  const change = agentChange(
    session({
      workflow: { name: 'Ticket delivery', nodes: [{ id: 'review', name: 'Review' }] },
      flow: { nodeId: 'review' },
      review: {
        status: '?? src/b.ts',
        diff: 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
        truncated: true,
      },
    }),
    'Fix the login redirect',
  );
  assert.equal(change.title, 'Fix the login redirect');
  assert.equal(change.origin, 'Agent · Ticket delivery · Review');
  assert.equal(change.branch, 'convoy/cvy-16');
  assert.deepEqual(
    change.files.map((file) => file.path),
    ['src/a.ts', 'src/b.ts'],
  );
  assert.deepEqual(changeSize(change.files), { additions: 1, deletions: 1 });
  assert.equal(change.loaded, true);
  assert.equal(change.truncated, true);
});

test('checks read plainly, latest first, and nothing is loaded before the first look', () => {
  const change = agentChange(
    session({
      checks: [
        { command: 'npm test', code: 0, at: '1', output: '' },
        { command: 'npm run lint', code: 2, at: '2', output: 'error' },
        { command: 'npm run build', code: 0, at: '3', output: '', concurrent: true },
      ],
    }),
  );
  assert.equal(change.title, 'New chat');
  assert.equal(change.origin, 'Agent');
  assert.equal(change.loaded, false);
  assert.deepEqual(
    change.checks.map((check) => [check.name, check.state, check.detail]),
    [
      ['npm run build', 'ignored', 'Doesn’t count · ran while other work was changing files'],
      ['npm run lint', 'failed', 'Failed (exit 2)'],
      ['npm test', 'passed', 'Passed'],
    ],
  );
});

test('the summary is the first paragraph of the agent’s last reply', () => {
  const change = agentChange(
    session({
      events: [
        { type: 'assistant', text: 'Earlier reply.' },
        { type: 'user', text: 'Thanks' },
        { type: 'assistant', text: 'Fixed the redirect.\n\nDetails follow.' },
      ],
    }),
  );
  assert.equal(change.summary, 'Fixed the redirect.');
  assert.equal(agentChange(session({ events: [] })).summary, undefined);
});

const pull = (fields) => ({
  id: 'link-1',
  number: 42,
  title: 'Keep the query string after sign-in',
  description: 'Keeps the path and query.\n\nCloses CVY-16.',
  author: { login: 'sam' },
  branch: 'sam/cvy-16-login',
  base: 'main',
  state: 'open',
  headSha: 'head',
  checks: [
    { name: 'test', state: 'passed', url: 'https://github.com/x/1' },
    { name: 'e2e', state: 'pending' },
  ],
  reviews: [],
  ...fields,
});

test('a pull request reads as a change: author, number, branches, description and checks', () => {
  const change = pullRequestChange(pull({}), 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n');
  assert.equal(change.origin, 'sam · GitHub pull request #42');
  assert.equal(change.branch, 'sam/cvy-16-login → main');
  assert.equal(change.summary, 'Keeps the path and query.');
  assert.deepEqual(change.files.map((file) => file.path), ['a.ts']);
  assert.deepEqual(
    change.checks.map((check) => [check.name, check.state, check.detail, check.url]),
    [
      ['test', 'passed', 'Passed', 'https://github.com/x/1'],
      ['e2e', 'ignored', 'Running', undefined],
    ],
  );
  assert.equal(change.loaded, true);
  assert.equal(pullRequestChange(pull({ description: '' }), undefined).loaded, false);
  assert.equal(pullRequestChange(pull({ description: '' }), undefined).summary, undefined);
});

test('each reviewer shows their latest decision, marked when it was on an older commit', () => {
  const states = reviewStates(
    pull({
      reviews: [
        { login: 'kim', state: 'approved', sha: 'old' },
        { login: 'kim', state: 'changes_requested', sha: 'old' },
        { login: 'kim', state: 'commented', sha: 'head' },
        { login: 'luke', state: 'approved', sha: 'head' },
      ],
    }),
  );
  assert.deepEqual(states, ['kim requested changes on an older commit', 'luke approved']);
});
