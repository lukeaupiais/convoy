import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/assignment.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { assignmentStateLabel } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('runner assignment states read in plain words', () => {
  assert.equal(assignmentStateLabel('reserved'), 'Starting');
  assert.equal(assignmentStateLabel('running'), 'Running');
  assert.equal(assignmentStateLabel('released'), 'Finished');
  assert.equal(assignmentStateLabel('uncertain'), 'Lost track');
  assert.equal(assignmentStateLabel('something-new'), 'something-new');
});
