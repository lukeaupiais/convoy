import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';

const source = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/knowledge/WikiWriter.tsx', import.meta.url),
      'utf8',
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  )
  .outputText.replace(/from ['"]([^'"]+)['"]/g, (_, name) => `from '${import.meta.resolve(name)}'`);
const { pageLinks } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
);

const targets = [
  { id: 'a1', title: 'Release checklist' },
  { id: 'b2', title: 'Runners [old]' },
];
const complete = (doc, pos = doc.length) =>
  pageLinks(() => targets)(new CompletionContext(EditorState.create({ doc }), pos, false));

test('[[ offers pages whose title matches what follows it', () => {
  assert.equal(complete('See [rel'), null);
  const result = complete('See [[rel');
  assert.equal(result.from, 4);
  assert.deepEqual(
    result.options.map((o) => o.label),
    ['Release checklist'],
  );
  assert.equal(complete('See [[').options.length, 2);
});

test('picking a page writes a Markdown wiki link and eats a closing ]]', () => {
  for (const [doc, pos] of [
    ['See [[run', 9],
    ['See [[run]]', 9],
  ]) {
    const state = EditorState.create({ doc });
    const result = pageLinks(() => targets)(new CompletionContext(state, pos, false));
    let changed = state;
    const view = { dispatch: (spec) => (changed = state.update(spec).state) };
    result.options[0].apply(view, result.options[0], result.from, pos);
    assert.equal(changed.doc.toString(), 'See [Runners \\[old\\]](wiki:b2)');
  }
});
