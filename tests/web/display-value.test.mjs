import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/display-value.ts', import.meta.url),
  'utf8',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { scalarLabel } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

test('stored values read as words', () => {
  assert.equal(scalarLabel(true), 'Yes');
  assert.equal(scalarLabel(false), 'No');
  assert.equal(scalarLabel(null), '—');
  assert.equal(scalarLabel(''), '—');
  assert.equal(scalarLabel(0), '0');
  assert.equal(scalarLabel('High'), 'High');
});
