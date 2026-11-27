import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/ticket-inline-edit.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { inlineTextPatch, inlineTextEditable } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('a title edit saves a single-line, trimmed title', () => {
  assert.deepEqual(inlineTextPatch('title', 'Old', '  New\n title  '), { title: 'New title' });
});

test('an empty or unchanged title is not saved', () => {
  assert.equal(inlineTextPatch('title', 'Old', '   '), null);
  assert.equal(inlineTextPatch('title', 'Old', ' Old '), null);
});

test('a description keeps its lines and may be cleared', () => {
  assert.deepEqual(inlineTextPatch('description', 'a', 'a\n\nb\n'), { description: 'a\n\nb' });
  assert.deepEqual(inlineTextPatch('description', 'a', ''), { description: '' });
  assert.equal(inlineTextPatch('description', 'a', 'a  \n'), null);
});

test('content owned by the source or blocked by a sync error is read only', () => {
  const link = (value) => ({ externalLinks: [value] });
  assert.equal(inlineTextEditable({}, 'title'), true);
  assert.equal(inlineTextEditable(link({ fieldOwnership: { title: 'external' } }), 'title'), false);
  assert.equal(
    inlineTextEditable(link({ fieldOwnership: { title: 'external' } }), 'description'),
    true,
  );
  assert.equal(inlineTextEditable(link({ syncState: 'error' }), 'description'), false);
});
