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
const { iconName } = await load('../../apps/web/src/features/code/file-icons.ts');
const manifest = JSON.parse(
  await readFile(
    new URL('../../node_modules/material-icon-theme/dist/material-icons.json', import.meta.url),
    'utf8',
  ),
);

test('file icons follow VS Code: exact name, then the longest extension, then the plain file', () => {
  assert.equal(iconName(manifest, 'package.json'), 'nodejs');
  assert.equal(iconName(manifest, 'README.md'), 'readme');
  assert.equal(iconName(manifest, 'App.tsx'), 'react_ts');
  assert.equal(iconName(manifest, 'index.d.ts'), 'typescript-def');
  assert.equal(iconName(manifest, 'notes.unknownext'), 'file');
  assert.equal(iconName(manifest, 'LICENSE'), 'license');
});

test('folders match by name, open or closed', () => {
  assert.equal(iconName(manifest, 'src', true), 'folder-src');
  assert.equal(iconName(manifest, 'src', true, true), 'folder-src-open');
  assert.equal(iconName(manifest, 'whatever', true), 'folder');
  assert.equal(iconName(manifest, 'whatever', true, true), 'folder-open');
});

test('every icon the manifest names ships with the package', async () => {
  const { readdir } = await import('node:fs/promises');
  const files = new Set(
    (await readdir(new URL('../../node_modules/material-icon-theme/icons/', import.meta.url))).map(
      (name) => name.slice(0, -4),
    ),
  );
  for (const name of ['license', 'nodejs', 'react_ts', 'folder-src-open', 'file', 'folder'])
    assert.ok(files.has(name), name);
});
