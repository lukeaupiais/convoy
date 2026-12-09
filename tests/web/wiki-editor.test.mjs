import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = async (path) =>
  ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
const local = (js, imports) =>
  js.replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const list = stub(await transpile('../../apps/web/src/shared/lib/list.ts'));
const imports = {
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  './WikiWriter': stub('export const WikiWriter = () => null;'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/ui/ListInput': stub(
    local(await transpile('../../apps/web/src/shared/ui/ListInput.tsx'), {
      '../lib/list': list,
    }),
  ),
};
const { WikiEditor } = await import(
  stub(local(await transpile('../../apps/web/src/features/knowledge/WikiEditor.tsx'), imports))
);

const page = (language) => ({
  id: 'page_1',
  revision: 2,
  state: 'active',
  draft: {
    title: 'Setup',
    body: 'Run it.',
    aliases: ['install', 'start'],
    language,
    applicability: '',
  },
});
const render = (initial, pages = []) =>
  renderToStaticMarkup(
    createElement(WikiEditor, {
      initial,
      place: {},
      projectId: 'p1',
      pages,
      onSaved: () => {},
      onClose: () => {},
    }),
  );

test('a new page starts with no language shown', () => {
  const html = render(null);
  assert.match(html, /New page/);
  assert.match(html, /aria-label="Title" placeholder="Untitled"/);
  assert.match(html, /placeholder="Not specified" value=""/);
  assert.doesNotMatch(html, /value="und"/);
});

test('aliases read as a comma list and a named language is kept', () => {
  const html = render(page('en'));
  assert.match(html, /value="install, start"/);
  assert.match(html, /value="en"/);
});

test('the page link search says when nothing can be linked', () => {
  assert.match(render(page('und')), /No published pages yet\./);
  const html = render(page('und'), [
    { id: 'p2', title: 'Deploy', state: 'active', publishedVersion: 1 },
    { id: 'p3', title: 'Old', state: 'archived', publishedVersion: 1 },
  ]);
  assert.match(html, />Deploy<\/button>/);
  assert.doesNotMatch(html, />Old<\/button>|No published pages/);
});
