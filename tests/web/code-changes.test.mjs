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
const { changes } = await load('../../apps/web/src/features/code/changes.ts');
const { fileTree, parentFolders } = await load('../../apps/web/src/features/code/file-tree.ts');

test('source control letters follow git status', () => {
  assert.deepEqual(
    changes(' M src/a.ts\nA  src/b.ts\n D old.ts\nR  was.ts -> now.ts\n?? new file.ts\n'),
    [
      { path: 'src/a.ts', letter: 'M' },
      { path: 'src/b.ts', letter: 'A' },
      { path: 'old.ts', letter: 'D' },
      { path: 'now.ts', letter: 'R' },
      { path: 'new file.ts', letter: 'U' },
    ],
  );
});

test('the file tree lists folders before files, each by name', () => {
  const tree = fileTree(['b.ts', 'src/z.ts', 'a.ts', 'src/lib/x.ts']);
  assert.deepEqual(
    tree.map((node) => node.name),
    ['src', 'a.ts', 'b.ts'],
  );
  assert.deepEqual(
    tree[0].children.map((node) => node.path),
    ['src/lib', 'src/z.ts'],
  );
  assert.deepEqual(parentFolders('src/lib/x.ts'), ['src', 'src/lib']);
});
