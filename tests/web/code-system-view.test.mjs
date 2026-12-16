import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/code/system-view.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { cursorMessage, readSystemViewMessage, systemViewPath } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('the System view is told which page frames it', () => {
  assert.equal(
    systemViewPath('http://127.0.0.1:5173'),
    '/embedded/index.html?host=http%3A%2F%2F127.0.0.1%3A5173',
  );
});

test('the System view is told which workspace is open', () => {
  assert.equal(
    systemViewPath('http://127.0.0.1:5173', '/home/me/.convoy/worktrees/shop'),
    '/embedded/index.html?host=http%3A%2F%2F127.0.0.1%3A5173&workspace=%2Fhome%2Fme%2F.convoy%2Fworktrees%2Fshop',
  );
});

test('the System view opens files inside the workspace at a line', () => {
  assert.deepEqual(readSystemViewMessage({ type: 'deepthought.ready' }), { type: 'ready' });
  assert.deepEqual(
    readSystemViewMessage({ type: 'deepthought.openFile', path: 'src/app.ts', line: 12 }),
    { type: 'open', path: 'src/app.ts', line: 12 },
  );
  assert.deepEqual(
    readSystemViewMessage({ type: 'deepthought.openFile', path: './src/app.ts', line: null }),
    { type: 'open', path: 'src/app.ts' },
  );
  assert.equal(readSystemViewMessage({ type: 'deepthought.openFile', path: '../etc/passwd' }), undefined);
  assert.equal(readSystemViewMessage({ type: 'deepthought.openFile', path: 42 }), undefined);
  assert.equal(readSystemViewMessage({ convoyPreview: '/' }), undefined);
  assert.equal(readSystemViewMessage('deepthought.ready'), undefined);
});

test('the System view hears where the cursor is', () => {
  assert.deepEqual(cursorMessage('src/app.ts', 3), {
    type: 'deepthought.cursor',
    path: 'src/app.ts',
    line: 3,
  });
});
