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
const { inboxCategory, inboxAction } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('attention statuses sort into Reviews, Decisions and Failures', () => {
  assert.equal(inboxCategory('Review needed'), 'review');
  assert.equal(inboxCategory('Decision needed'), 'decision');
  assert.equal(inboxCategory('Answer required'), 'decision');
  assert.equal(inboxCategory('Permission required'), 'decision');
  for (const status of [
    'Inspect failure',
    'Workflow start failed',
    'Recovery needed',
    'Outcome uncertain',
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
