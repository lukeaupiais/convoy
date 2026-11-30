import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const imports = {
  '../../shared/api/runtime': stub('export const command = async () => ({ result: {} });'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/ui/ConfirmDialog': stub('export const confirmAction = async () => true;'),
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/knowledge/CollectionSettings.tsx', import.meta.url),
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
  .outputText.replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { CollectionSettings } = await import(stub(js));

const page = (id, title, extra = {}) => ({
  id,
  title,
  state: 'active',
  publishedVersion: 1,
  ...extra,
});
const render = (props) =>
  renderToStaticMarkup(
    createElement(CollectionSettings, { pages: [], projectId: 'p1', onDone: () => {}, ...props }),
  );
const tag = (html, label) => html.match(new RegExp(`<[^>]*aria-label="${label}"[^>]*>`))?.[0];

test('a new collection has no page list and no archive option', () => {
  const html = render({});
  assert.match(html, /<h1>New collection<\/h1>/);
  assert.doesNotMatch(html, /<h2>Pages<\/h2>/);
  assert.doesNotMatch(html, /<summary>/);
});

test('only published, active pages can start the collection', () => {
  const html = render({
    pages: [
      page('a', 'Guide'),
      page('b', 'Draft', { publishedVersion: undefined }),
      page('c', 'Old', { state: 'archived' }),
    ],
  });
  assert.doesNotMatch(tag(html, 'Start with Guide'), /disabled/);
  assert.match(tag(html, 'Start with Draft'), /disabled/);
  assert.match(tag(html, 'Start with Old'), /disabled/);
});

test('saved start pages are ticked unless they can no longer start it', () => {
  const html = render({
    collection: { id: 'k', name: 'Docs', state: 'active', startPageIds: ['a', 'b'] },
    pages: [page('a', 'Guide'), page('b', 'Draft', { publishedVersion: undefined })],
  });
  assert.match(tag(html, 'Start with Guide'), /checked/);
  assert.doesNotMatch(tag(html, 'Start with Draft'), /checked/);
});

test('the first page can’t move up and the last can’t move down', () => {
  const html = render({ pages: [page('a', 'First'), page('b', 'Last')] });
  assert.match(tag(html, 'Move First up'), /disabled/);
  assert.doesNotMatch(tag(html, 'Move First down'), /disabled/);
  assert.doesNotMatch(tag(html, 'Move Last up'), /disabled/);
  assert.match(tag(html, 'Move Last down'), /disabled/);
});

test('the archive section names what its button does', () => {
  const active = render({ collection: { id: 'k', name: 'Docs', state: 'active' } });
  assert.match(active, /<summary>Archive<\/summary>/);
  assert.match(active, />Archive collection<\/button>/);
  const archived = render({ collection: { id: 'k', name: 'Docs', state: 'archived' } });
  assert.match(archived, /<summary>Restore<\/summary>/);
  assert.match(archived, />Restore collection<\/button>/);
});
