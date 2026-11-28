import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/ui/menu-focus.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { nextMenuItem } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('arrow keys move through menu items and wrap', () => {
  assert.equal(nextMenuItem('ArrowDown', -1, 3), 0);
  assert.equal(nextMenuItem('ArrowDown', 2, 3), 0);
  assert.equal(nextMenuItem('ArrowUp', -1, 3), 2);
  assert.equal(nextMenuItem('ArrowUp', 0, 3), 2);
});

test('Home and End jump; other keys and empty menus do nothing', () => {
  assert.equal(nextMenuItem('Home', 2, 3), 0);
  assert.equal(nextMenuItem('End', 0, 3), 2);
  assert.equal(nextMenuItem('Enter', 0, 3), null);
  assert.equal(nextMenuItem('ArrowDown', -1, 0), null);
});
