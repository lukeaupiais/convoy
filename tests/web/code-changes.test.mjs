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
const { changes, treeLetters } = await load('../../apps/web/src/features/code/changes.ts');
const { fileTree, parentFolders, staleFolder, movedPath, folderOf, within } = await load('../../apps/web/src/features/code/file-tree.ts');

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

test('the file tree shows each loaded folder and leaves unopened ones empty', () => {
  const entry = (name, folder = false) => ({ name, folder, ignored: false });
  const listings = new Map([
    ['', [entry('lib', true), entry('src', true), entry('a.ts')]],
    ['src', [entry('deep', true), entry('z.ts')]],
  ]);
  const tree = fileTree(listings);
  assert.deepEqual(
    tree.map((node) => [node.path, !!node.children]),
    [
      ['lib', false],
      ['src', true],
      ['a.ts', false],
    ],
  );
  assert.deepEqual(
    tree[1].children.map((node) => node.path),
    ['src/deep', 'src/z.ts'],
  );
  assert.deepEqual(parentFolders('src/lib/x.ts'), ['src', 'src/lib']);

  // A path made or deleted in the terminal reloads the nearest loaded folder that shows it wrongly.
  assert.equal(staleFolder(listings, 'src/new.ts', false), 'src');
  assert.equal(staleFolder(listings, 'src/z.ts', false), undefined);
  assert.equal(staleFolder(listings, 'src/z.ts', true), 'src');
  assert.equal(staleFolder(listings, 'lib/x.ts', false), undefined);
  assert.equal(staleFolder(listings, 'docs/', false), '');
  assert.equal(staleFolder(listings, 'src/deep/gone.ts', true), undefined);
});

test('the explorer colours changed files and the folders that hold them, modified first', () => {
  const letters = treeLetters([
    { path: 'src/new.ts', letter: 'U' },
    { path: 'src/lib/a.ts', letter: 'M' },
    { path: 'docs/old.md', letter: 'D' },
    { path: 'top.ts', letter: 'A' },
  ]);
  assert.deepEqual(Object.fromEntries(letters), {
    'src/new.ts': 'U',
    src: 'M',
    'src/lib/a.ts': 'M',
    'src/lib': 'M',
    'docs/old.md': 'D',
    docs: 'D',
    'top.ts': 'A',
  });
});

test('moving a folder carries the paths inside it, and nothing else', () => {
  assert.equal(movedPath('src/lib/a.ts', 'src/lib', 'src/util'), 'src/util/a.ts');
  assert.equal(movedPath('src/lib', 'src/lib', 'src/util'), 'src/util');
  assert.equal(movedPath('src/library/a.ts', 'src/lib', 'src/util'), 'src/library/a.ts');
  assert.equal(folderOf('src/lib/a.ts'), 'src/lib');
  assert.equal(folderOf('a.ts'), '');
  assert.ok(within('src/lib/a.ts', 'src'));
  assert.ok(!within('srcs/a.ts', 'src'));
});
