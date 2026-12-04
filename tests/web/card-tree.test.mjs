import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const read = async (path) => ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const sprints = await read('../../apps/web/src/features/board/sprints.ts');
const tree = (await read('../../apps/web/src/features/board/card-tree.ts')).replace(/^import[\s\S]*?;\n/gm, '');
const { cardTrees } = await import('data:text/javascript;base64,' + Buffer.from(sprints.replace(/^import[\s\S]*?;\n/gm, '') + tree).toString('base64'));

test('a card knows its parent title and how many of its sub-tasks are done, at any depth', () => {
  const trees = cardTrees([
    { id: 1, title: 'Guest checkout', status: 'In progress' },
    { id: 2, title: 'Address form', status: 'In progress', parentId: 1 },
    { id: 3, title: 'Postcode format', status: 'Done', parentId: 2 },
    { id: 4, title: 'Error copy', status: 'Ready', parentId: 2 },
    { id: 5, title: 'Orphan', status: 'Ready', parentId: 99 },
  ]);
  assert.deepEqual(trees.get(1), { done: 0, total: 1 });
  assert.deepEqual(trees.get(2), { parentTitle: 'Guest checkout', done: 1, total: 2 });
  assert.deepEqual(trees.get(3), { parentTitle: 'Address form', done: 0, total: 0 });
  assert.equal(trees.get(5), undefined);
});
