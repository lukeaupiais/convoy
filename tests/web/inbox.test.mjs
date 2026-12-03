import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/sessions/inbox.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { inboxCategory, inboxAction, inboxDetail } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('anything waiting on a person is a review; only what went wrong is Failed', () => {
  for (const status of [
    'Review needed',
    'Decision needed',
    'Answer needed',
    'Approval needed',
    'Waiting to continue',
    'Review requested',
  ])
    assert.equal(inboxCategory(status), 'review', status);
  for (const status of [
    'Failed',
    'Workflow start failed',
    'Workflow start blocked',
    'Recovery needed',
    'Check what happened',
  ])
    assert.equal(inboxCategory(status), 'failed', status);
});

test('a row that can’t be answered in place offers one plain action', () => {
  assert.equal(inboxAction('review', 'Review needed'), 'Review changes');
  assert.equal(inboxAction('review', 'Answer needed'), 'Answer');
  assert.equal(inboxAction('review', 'Waiting to continue'), 'Open');
  assert.equal(inboxAction('failed', 'Failed'), 'Inspect');
});

test('the detail line never repeats the status', () => {
  assert.equal(inboxDetail('Decision needed'), 'Decision needed');
  assert.equal(inboxDetail('Approval needed', 'Approval needed: bash'), 'Approval needed: bash');
  assert.equal(inboxDetail('Answer needed', 'Which branch?'), 'Answer needed · Which branch?');
});

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const pageSource = await readFile(
  new URL('../../apps/web/src/features/sessions/Inbox.tsx', import.meta.url),
  'utf8',
);
const pageJs = ts
  .transpileModule(pageSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  .outputText.replace(/import ['"]\.\/inbox\.css['"];\n/, '')
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/api\/runtime['"]/,
    `from '${stub('export const useRuntime = () => ({}); export const command = async () => {};')}'`,
  )
  .replace(
    /from ['"]\.\/attention['"]/,
    `from '${stub('export const attentionItems = () => [];')}'`,
  )
  .replace(/from ['"]\.\/inbox['"]/, `from '${stub(js)}'`)
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/error['"]/,
    `from '${stub('export const errorMessage = (error) => String(error);')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/time['"]/,
    `from '${stub('export const formatDateTime = (value) => `on ${value}`;')}'`,
  )
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { InboxPage } = await import(stub(pageJs));
const page = (inbox) =>
  renderToStaticMarkup(createElement(InboxPage, { inbox: { items: [], ...inbox }, open() {} }));

test('the Inbox says Loading only while loading, and nothing when Convoy is unreachable', () => {
  assert.match(page({ loading: true, disconnected: false }), /Loading…/);
  assert.match(page({ loading: false, disconnected: false }), /Nothing needs you right now/);
  // The page-wide connection notice explains an unreachable Convoy; the Inbox stays quiet.
  const offline = page({ loading: true, disconnected: true });
  assert.doesNotMatch(offline, /Loading|Nothing needs you|Couldn’t/);
});

test('rows from the same workflow show when each one last changed', () => {
  const html = page({
    loading: false,
    disconnected: false,
    items: [
      {
        id: 'run:a',
        title: 'Release notes',
        status: 'Decision needed',
        category: 'review',
        at: 'Mon',
        target: { kind: 'workflow', id: 'a' },
      },
      {
        id: 'run:b',
        title: 'Release notes',
        status: 'Decision needed',
        category: 'review',
        at: 'Tue',
        target: { kind: 'workflow', id: 'b' },
      },
    ],
  });
  assert.match(html, /Decision needed · <time dateTime="Mon">on Mon<\/time>/);
  assert.match(html, /<time dateTime="Tue">on Tue<\/time>/);
});

test('a waiting tool call or decision step is answered from its row', () => {
  const html = page({
    loading: false,
    disconnected: false,
    items: [
      {
        id: 'session:a',
        title: 'Migrate billing',
        status: 'Approval needed',
        reason: 'Approval needed: Write file',
        category: 'review',
        answer: { sessionId: 'a', approvalId: 'p1' },
        target: { kind: 'conversation', id: 'a' },
      },
      {
        id: 'session:b',
        title: 'Fix flaky test',
        status: 'Decision needed',
        category: 'review',
        answer: { sessionId: 'b', instance: 'one' },
        target: { kind: 'conversation', id: 'b' },
      },
      {
        id: 'session:c',
        title: 'Add rate limiting',
        status: 'Failed',
        category: 'failed',
        target: { kind: 'conversation', id: 'c' },
      },
      {
        id: 'session:d',
        title: 'Cache project list',
        status: 'Failed',
        category: 'failed',
        answer: { sessionId: 'd', instance: 'two', retry: true },
        target: { kind: 'conversation', id: 'd' },
      },
    ],
  });
  assert.match(html, />Allow<\/button>.*>Deny<\/button>/);
  assert.match(html, />Approve<\/button>.*>Request changes<\/button>/);
  assert.match(html, /inbox-failed.*>Inspect<\/button>/);
  assert.match(html, /Cache project list.*>Retry<\/button>/);
  assert.match(html, /Reviews <span>2<\/span>.*Failed <span>2<\/span>/);
});

test('a mention is its own Inbox category and quotes the comment', () => {
  assert.equal(inboxCategory('Mentioned'), 'mention');
  assert.equal(inboxDetail('Mentioned', 'Can you check?'), '“Can you check?”');
});
