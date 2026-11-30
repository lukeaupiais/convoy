import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const compile = async (file, jsx) =>
  ts.transpileModule(
    await readFile(new URL(`../../apps/web/src/features/chat/${file}`, import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        ...(jsx && { jsx: ts.JsxEmit.ReactJSX }),
      },
    },
  ).outputText;
const js = (await compile('MessageText.tsx', true))
  .replace(/from ['"]\.\/message-format['"]/, `from '${url(await compile('message-format.ts'))}'`)
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/ui\/useTransient['"]/,
    `from '${url(`import { useState } from '${import.meta.resolve('react')}'; export const useTransient = () => useState();`)}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/browser['"]/,
    `from '${url('export const copyText = async () => {};')}'`,
  )
  .replace(
    /from ['"](react\/jsx-runtime|react|lucide-react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { MessageText } = await import(url(js));
const render = (text) => renderToStaticMarkup(createElement(MessageText, { text }));

test('chat messages render inline code, bold and safe links', () => {
  const html = render('Run `npm test` for **all** of [the docs](https://example.com/a).');
  assert.match(html, /<code>npm test<\/code>/);
  assert.match(html, /<strong>all<\/strong>/);
  assert.match(
    html,
    /<a href="https:\/\/example\.com\/a" target="_blank" rel="noopener noreferrer">the docs<\/a>/,
  );
});

test('an unsafe link stays as plain text and markup is never interpreted', () => {
  const html = render('[click](javascript:alert(1)) <img src=x onerror=alert(1)>');
  assert.doesNotMatch(html, /<a |<img/);
  assert.match(html, /\[click\]\(javascript:alert\(1\)\)/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('headings, lists and code blocks get their own elements with a copy button', () => {
  const html = render('## Plan\n\n1. Build\n2. Test\n\n```sh\nnpm test\n```');
  assert.match(html, /<h3>Plan<\/h3>/);
  assert.match(html, /<ol><li>Build<\/li><li>Test<\/li><\/ol>/);
  assert.match(html, /<span>sh<\/span><button type="button" aria-label="Copy code">/);
  assert.match(html, /<pre><code>npm test<\/code><\/pre>/);
  assert.match(render('```\nx\n```'), /<span>Code<\/span>/);
});
