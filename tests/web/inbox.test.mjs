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

test('attention statuses sort into Reviews, Decisions and Failures', () => {
  assert.equal(inboxCategory('Review needed'), 'review');
  assert.equal(inboxCategory('Decision needed'), 'decision');
  assert.equal(inboxCategory('Answer needed'), 'decision');
  assert.equal(inboxCategory('Approval needed'), 'decision');
  for (const status of [
    'Inspect failure',
    'Workflow start failed',
    'Recovery needed',
    'Check what happened',
  ])
    assert.equal(inboxCategory(status), 'failure');
});

test('each category offers one plain action', () => {
  assert.deepEqual(inboxAction, {
    review: 'Review changes',
    decision: 'Decide',
    failure: 'Inspect',
  });
});

test('the detail line never repeats the status', () => {
  assert.equal(inboxDetail('Decision needed'), 'Decision needed');
  assert.equal(inboxDetail('Approval needed', 'Approval needed: bash'), 'Approval needed: bash');
  assert.equal(inboxDetail('Question', 'Which branch?'), 'Question · Which branch?');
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
    `from '${stub('export const useRuntime = () => ({});')}'`,
  )
  .replace(
    /from ['"]\.\/attention['"]/,
    `from '${stub('export const attentionItems = () => [];')}'`,
  )
  .replace(/from ['"]\.\/inbox['"]/, `from '${stub(js)}'`)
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
        category: 'decision',
        at: 'Mon',
        target: { kind: 'workflow', id: 'a' },
      },
      {
        id: 'run:b',
        title: 'Release notes',
        status: 'Decision needed',
        category: 'decision',
        at: 'Tue',
        target: { kind: 'workflow', id: 'b' },
      },
    ],
  });
  assert.match(html, /Decision needed · <time dateTime="Mon">on Mon<\/time>/);
  assert.match(html, /<time dateTime="Tue">on Tue<\/time>/);
});
