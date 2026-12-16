import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../../apps/web/src/features/code/PluginOutput.tsx', import.meta.url), 'utf8');
const js = ts
  .transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } })
  .outputText.replace(/from ['"](react[^'"]*)['"]/g, (_, name) => `from '${import.meta.resolve(name)}'`);
const { outputParts } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

test('file locations in a plugin command’s output become links to the file and line', () => {
  assert.deepEqual(outputParts('Callers of CodePage:\n  ./apps/web/src/app/routes.tsx:41 <CodePage />\n  src/a.ts:2'), [
    { text: 'Callers of CodePage:\n  ' },
    { path: 'apps/web/src/app/routes.tsx', line: 41, text: './apps/web/src/app/routes.tsx:41' },
    { text: ' <CodePage />\n  ' },
    { path: 'src/a.ts', line: 2, text: 'src/a.ts:2' },
  ]);
  assert.deepEqual(outputParts('no files here: 12'), [{ text: 'no files here: 12' }]);
});
