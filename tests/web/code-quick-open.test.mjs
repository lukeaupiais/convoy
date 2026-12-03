import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const load = async (path) => {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
};
const { fuzzyMatch, rankFiles } = await load('../../apps/web/src/features/code/fuzzy.ts');

test('fuzzy matching needs every query character in order', () => {
  assert.deepEqual(fuzzyMatch('mld', 'Move Line Down')?.positions, [0, 5, 10]);
  assert.equal(fuzzyMatch('xyz', 'Move Line Down'), undefined);
  assert.equal(fuzzyMatch('', 'anything')?.score, 0);
});

test('quick open ranks a file name match above a folder match', () => {
  const ranked = rankFiles('util', ['utilities/readme.md', 'src/util.ts', 'src/app.ts']);
  assert.deepEqual(
    ranked.map((file) => file.path),
    ['src/util.ts', 'utilities/readme.md'],
  );
  assert.deepEqual(ranked[0].positions, [4, 5, 6, 7]);
});
