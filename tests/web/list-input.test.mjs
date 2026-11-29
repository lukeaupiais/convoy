import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/list.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { parseList } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('comma lists are trimmed and drop empty items', () => {
  assert.deepEqual(parseList(' gpu, linux ,,arm '), ['gpu', 'linux', 'arm']);
  assert.deepEqual(parseList(''), []);
});

test('a trailing comma while typing adds no empty item', () => {
  assert.deepEqual(parseList('gpu,'), ['gpu']);
  assert.deepEqual(parseList('gpu, '), ['gpu']);
});
