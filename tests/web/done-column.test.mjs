import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/board/done-column.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { doneColumnId } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const columns = (...names) => names.map((name, index) => ({ id: `c${index}`, name }));

test('the finished-work column is found by its usual names', () => {
  assert.equal(doneColumnId(columns('Backlog', 'Doing', 'Done')), 'c2');
  assert.equal(doneColumnId(columns('Inbox', 'Doing', 'Complete')), 'c2');
  assert.equal(doneColumnId(columns('Questions', 'Completed ')), 'c1');
});

test('boards without one keep every column open', () => {
  assert.equal(doneColumnId(columns('Backlog', 'Doing', 'Review')), undefined);
  assert.equal(doneColumnId(columns('Not done yet')), undefined);
});
