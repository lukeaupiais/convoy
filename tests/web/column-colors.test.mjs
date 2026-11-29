import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/board/column-colors.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { columnColor } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
);

test('named column colours use theme shades rather than raw CSS colours', () => {
  assert.equal(columnColor('blue'), '#7aa2c8');
  assert.equal(columnColor('violet'), '#a593cf');
  assert.equal(columnColor('slate'), '#8fa3ad');
});

test('a hex colour is kept and anything else falls back to teal', () => {
  assert.equal(columnColor('#648d7d'), '#648d7d');
  assert.equal(columnColor(undefined), '#6fb6a8');
  assert.equal(columnColor('chartreuse'), '#6fb6a8');
});
