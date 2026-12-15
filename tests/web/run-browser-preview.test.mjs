import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/RunBrowserPreview.tsx', import.meta.url),
  'utf8',
);
const compiled = ts
  .transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  .outputText.replace(
    /from ['"](react(?:\/jsx-runtime)?|lucide-react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { RunBrowserPreview } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);
const render = (props) => renderToStaticMarkup(createElement(RunBrowserPreview, props));
const browser = { url: 'https://jobs.example.com/apply', title: 'Apply', frame: 7 };

test('shows the live page and a way into the run chat', () => {
  const html = render({ session: { id: 's 1', browser }, openChat: () => {} });
  assert.match(html, /src="\/api\/sessions\/s%201\/browser\.jpg\?n=7"/);
  assert.match(html, /What the agent sees/);
  assert.match(html, /jobs\.example\.com\/apply/);
  assert.match(html, /Watch in agent chat/);
});

test('says when you hold the browser, and has no chat button without a chat', () => {
  const html = render({ session: { id: 's', browser: { ...browser, control: 'you' } } });
  assert.match(html, /You have the browser/);
  assert.doesNotMatch(html, /Watch in agent chat/);
});

test('shows nothing when the run has no browser', () => {
  assert.equal(render({ session: { id: 's' } }), '');
});
