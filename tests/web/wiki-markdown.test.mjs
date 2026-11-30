import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = async (path) =>
  ts
    .transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    })
    .outputText.replace(
      /from ['"](react\/jsx-runtime|react|react-markdown|remark-gfm)['"]/g,
      (_, name) => `from '${import.meta.resolve(name)}'`,
    );
const navigation = url(await transpile('../../apps/web/src/features/knowledge/wiki-navigation.ts'));
const { WikiMarkdown } = await import(
  url(
    (await transpile('../../apps/web/src/features/knowledge/WikiMarkdown.tsx')).replace(
      /from ['"]\.\/wiki-navigation['"]/,
      `from '${navigation}'`,
    ),
  )
);
const location = { projectId: 'p', collectionId: 'c', pageId: 'home' };
const render = (text, headings) =>
  renderToStaticMarkup(createElement(WikiMarkdown, { text, location, headings }));

test('a top-level heading renders as h2 with a link to its section', () => {
  const html = render('# Setup\n\nText', [{ heading: 'Setup', anchor: 'setup', startLine: 1 }]);
  assert.match(html, /<h2 id="wiki-section-setup">Setup<a class="wiki-heading-link"/);
  assert.match(
    html,
    /aria-label="Link to Setup" href="#wiki\?project=p&amp;collection=c&amp;page=home&amp;section=setup"/,
  );
  assert.doesNotMatch(html, /<h1/);
});

test('wiki links point at the page and section in the same project', () => {
  const html = render('[Guide](wiki:guide#install) and [Up](#setup)');
  assert.match(html, /href="#wiki\?project=p&amp;page=guide&amp;section=install"/);
  assert.match(html, /href="#wiki\?project=p&amp;collection=c&amp;page=home&amp;section=setup"/);
  assert.doesNotMatch(html, /target="_blank"/);
});

test('web links open in a new tab', () => {
  assert.match(
    render('[Docs](https://example.com)'),
    /<a href="https:\/\/example.com" rel="noopener noreferrer" target="_blank">Docs<\/a>/,
  );
});

test('raw HTML is dropped and unsafe links are blanked', () => {
  const html = render('<script>alert(1)</script>\n\n[x](javascript:alert(1))');
  assert.doesNotMatch(html, /<script|javascript:/);
});

test('images become links and tables are wrapped for scrolling', () => {
  const html = render('![Diagram](https://example.com/a.png)\n\n| A |\n| - |\n| 1 |');
  assert.match(
    html,
    /<a href="https:\/\/example.com\/a.png" target="_blank" rel="noopener noreferrer">Diagram<\/a>/,
  );
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<div class="wiki-table"><table>/);
});
