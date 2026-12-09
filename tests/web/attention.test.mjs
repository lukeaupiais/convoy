import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function compile(file) {
  return ts.transpileModule(
    await readFile(
      new URL(`../../apps/web/src/features/sessions/${file}`, import.meta.url),
      'utf8',
    ),
    {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    },
  ).outputText;
}
const runState = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(await readFile(new URL('../../apps/web/src/shared/lib/run-state.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString('base64')}`;
const url = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const compiled = (await compile('attention.ts')).replace(
  "from './sessionMonitor'",
  `from '${url((await compile('sessionMonitor.ts')).replace("from '../../shared/lib/tool-names'", `from '${url('export const toolName = (tool) => tool;')}'`).replace("from '../../shared/lib/run-state'", `from '${runState}'`))}'`,
).replace("from '../../shared/lib/run-state'", `from '${runState}'`);
const { attentionItems } = await import(url(compiled));
const session = (id, status) => ({
  id,
  title: id,
  status,
  events: [],
  updatedAt: '2026-10-05T12:00:00Z',
});
const state = (extra = {}) => ({
  sessions: [],
  tickets: [],
  workflows: [],
  workflowRuns: [],
  ...extra,
});

test('attention excludes ordinary progress and completed replies and persists until resolved', () => {
  const snapshot = state({
    sessions: [
      session('working', 'running'),
      session('queued', 'queued'),
      { ...session('reply', 'awaiting_review'), events: [{ type: 'assistant' }] },
      { ...session('question', 'waiting_question'), conversationId: 'chat-question' },
    ],
  });
  assert.deepEqual(
    attentionItems(snapshot).map((item) => item.target),
    [{ kind: 'conversation', id: 'chat-question' }],
  );
  assert.equal(attentionItems(snapshot).length, 1);
  snapshot.sessions[3].status = 'running';
  assert.equal(attentionItems(snapshot).length, 0);
});

test('independent decisions and sessionless failures have direct targets and no duplicate effects', () => {
  const snapshot = state({
    workflows: [
      {
        id: 'audit',
        version: 4,
        name: 'Document audit',
        nodes: [{ id: 'sign', name: 'Sign off' }],
      },
    ],
    workflowRuns: [
      {
        id: 'review',
        independent: true,
        workflowId: 'audit',
        workflowVersion: 4,
        status: 'waiting_gate',
        nodeId: 'sign',
      },
      {
        id: 'uncertain',
        independent: true,
        workflowId: 'audit',
        workflowVersion: 4,
        status: 'failed',
      },
      { id: 'done', independent: true, status: 'completed' },
      {
        id: 'ineligible',
        independent: true,
        status: 'waiting_gate',
        humanTaskReviewerEligible: false,
      },
    ],
    tickets: [{ id: 42, title: 'Inventory import', projectId: 'warehouse' }],
    automationDecisions: [{ triggerKey: 'start-import', ticketId: 42, status: 'failed' }],
    workflowEffects: [
      { effectKey: 'uncertain:one:node', status: 'uncertain', operation: 'write_file' },
    ],
  });
  const items = attentionItems(snapshot);
  assert.equal(items.length, 3);
  assert.deepEqual(
    items.map((item) => item.target),
    [
      { kind: 'workflow', id: 'review' },
      { kind: 'workflow', id: 'uncertain' },
      { kind: 'ticket', id: 42 },
    ],
  );
  assert.equal(items[0].title, 'Document audit');
  // The step names the decision, so runs of one workflow can be told apart.
  assert.equal(items[0].reason, 'Sign off');
  assert.equal(items[1].status, 'Needs you');
});

test('a workflow represented by a conversation produces a single attention item', () => {
  const snapshot = state({
    sessions: [
      {
        ...session('agent', 'waiting_gate'),
        conversationId: 'conversation',
        flow: { id: 'run', instance: 'one' },
      },
    ],
    workflowRuns: [{ id: 'run', independent: true, status: 'waiting_gate' }],
    workflowEffects: [{ effectKey: 'run:one:node', status: 'uncertain', operation: 'write_file' }],
  });
  assert.equal(attentionItems(snapshot).length, 1);
  assert.deepEqual(attentionItems(snapshot)[0].target, {
    kind: 'conversation',
    id: 'conversation',
  });
});

test('workspace changes waiting on a review open the review page', () => {
  const snapshot = state({
    sessions: [
      {
        ...session('chat-done', 'awaiting_review'),
        workspace: { path: '/w', branch: 'convoy/cvy-1' },
        conversationId: 'conversation',
      },
    ],
  });
  assert.deepEqual(
    attentionItems(snapshot).map((item) => [item.status, item.target]),
    [['Needs you', { kind: 'review', id: 'chat-done' }]],
  );
});

test('a pull request asks for review when the connection account is requested and has not reviewed the head', () => {
  const pull = {
    id: 'l1',
    connectionId: 'gh',
    title: 'Keep the query string',
    number: 42,
    author: { login: 'sam' },
    state: 'open',
    headSha: 'new',
    requestedReviewers: ['luke'],
    reviews: [{ login: 'luke', state: 'approved', sha: 'old' }],
    updatedAt: '2026-12-02T10:00:00Z',
  };
  const connection = { id: 'gh', login: 'luke' };
  const items = attentionItems(state({ githubConnections: [connection], pullRequests: [pull] }));
  assert.deepEqual(
    items.map((item) => [item.status, item.reason, item.target]),
    [['Needs you', 'Review requested by sam · pull request #42', { kind: 'review', id: 'pull-l1' }]],
  );
  for (const other of [
    { ...pull, state: 'merged' },
    { ...pull, requestedReviewers: ['kim'] },
    { ...pull, reviews: [{ login: 'luke', state: 'commented', sha: 'new' }] },
  ])
    assert.equal(
      attentionItems(state({ githubConnections: [connection], pullRequests: [other] })).length,
      0,
    );
  assert.equal(
    attentionItems(state({ githubConnections: [{ id: 'gh' }], pullRequests: [pull] })).length,
    0,
  );
});

test('a mention names who wrote it and the ticket, and opens that ticket', () => {
  const [item] = attentionItems(
    state({
      tickets: [{ id: 16, title: 'Fix the login redirect' }],
      projectMembers: [{ projectId: 'p', userId: 'kim', displayName: 'Kim' }],
      mentions: [
        {
          id: 'm1',
          userId: 'luke',
          ticketId: 16,
          entryId: 'e1',
          by: { kind: 'user', id: 'kim' },
          at: '2026-12-03T10:00:00Z',
          excerpt: '@Luke can you check?',
        },
      ],
    }),
  );
  assert.equal(item.title, 'Fix the login redirect');
  assert.deepEqual(item.from, { kind: 'person', name: 'Kim' });
  assert.equal(item.ticketId, 16);
  assert.equal(item.status, 'Mentioned');
  assert.equal(item.reason, '@Luke can you check?');
  assert.equal(item.mentionId, 'm1');
  assert.deepEqual(item.target, { kind: 'ticket', id: 16 });
});
