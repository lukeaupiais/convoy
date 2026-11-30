import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const stubs = {
  '../../shared/api/runtime': 'export const command = async () => ({ result: { pages: [] } });',
  '../../shared/ui/Select': `import { jsx } from '${import.meta.resolve('react/jsx-runtime')}';
    export const Select = ({ children, ...props }) => jsx('select', { ...props, children });`,
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/knowledge/KnowledgePicker.tsx', import.meta.url),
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
  .outputText.replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(/from ['"](\.\.?\/[^'"]+)['"]/g, (match, path) =>
    path in stubs ? `from '${url(stubs[path])}'` : match,
  );
const { KnowledgePicker } = await import(url(js));
const render = (collections, value) =>
  renderToStaticMarkup(
    createElement(KnowledgePicker, {
      state: { knowledgeCollections: collections },
      value,
      onChange() {},
    }),
  );
const docs = { id: 'docs', name: 'Docs', projectId: 'p', state: 'active', revision: 1 };

test('the picker says when there are no wiki collections', () => {
  const html = render([], { collectionIds: [] });
  assert.match(html, /No wiki collections yet\. Create one with New collection in Wiki\./);
  assert.doesNotMatch(html, /Entry page/);
});

test('the entry page appears only once a collection is chosen', () => {
  const none = render([docs, { ...docs, id: 'old', name: 'Old', state: 'archived' }], {
    collectionIds: [],
  });
  assert.match(none, /Docs/);
  assert.doesNotMatch(none, /Old/);
  assert.doesNotMatch(none, /Entry page/);
  const chosen = render([docs], {
    collectionIds: ['docs'],
    entryPage: { pageId: 'intro', version: 3 },
  });
  assert.match(chosen, /Entry page/);
  assert.match(chosen, /Loading pages…/);
  assert.doesNotMatch(chosen, />[^<]*intro/);
});
