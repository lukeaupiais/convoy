import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// settings.ts imports CodeMirror, so only its pure helper is loaded here.
const source = await readFile(
  new URL('../../apps/web/src/features/code/settings.ts', import.meta.url),
  'utf8',
);
const helper = source.slice(source.indexOf('export function detectIndentation'));
const js = ts.transpileModule(helper.slice(0, helper.indexOf('\n}\n') + 3), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { detectIndentation } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('Detect Indentation finds a file’s own indentation', () => {
  assert.deepEqual(detectIndentation('a {\n  b {\n    c;\n  }\n}\n'), {
    insertSpaces: true,
    tabSize: 2,
  });
  assert.deepEqual(detectIndentation('a {\n\tb;\n\t\tc;\n}\n'), {
    insertSpaces: false,
    tabSize: undefined,
  });
  assert.equal(detectIndentation('flat\ntext\n'), undefined);
});
