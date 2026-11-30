import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/humanize.ts', import.meta.url),
  'utf8',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { humanize } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

test('field keys read as sentence-case words', () => {
  assert.equal(humanize('workType'), 'Work type');
  assert.equal(humanize('due_date'), 'Due date');
  assert.equal(humanize('fromColumnId'), 'From column ID');
  assert.equal(humanize('id'), 'ID');
  assert.equal(humanize('status'), 'Status');
});
