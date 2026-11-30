import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/chat/ChangeReview.tsx', import.meta.url),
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
    /from ['"](react\/jsx-runtime|react|lucide-react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/number['"]/,
    `from '${url('export const countLabel = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;')}'`,
  );
const { ChangeReview } = await import(url(js));
const render = (session, refreshing = false) =>
  renderToStaticMarkup(
    createElement(ChangeReview, {
      open: false,
      session: { checks: [], ...session },
      refreshing,
      onRefresh() {},
      onClose() {},
    }),
  );

test('change review says when it is looking and when there is nothing yet', () => {
  assert.match(render({}, true), /Looking for changes…/);
  const empty = render({});
  assert.match(empty, /No changed files/);
  assert.match(empty, /No checks recorded\./);
  assert.match(empty, /No changes yet\./);
});

test('change review lists each changed file once and reads its checks plainly', () => {
  const html = render({
    review: {
      status: ' M src/a.ts\n?? src/b.ts\n',
      diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@\n-old\n+new\n',
      truncated: true,
    },
    checks: [
      { command: 'npm test', code: 0, at: '1' },
      { command: 'npm run lint', code: 2, at: '2' },
      { command: 'npm run build', code: 0, at: '3', concurrent: true },
    ],
  });
  assert.match(html, /2 changed files/);
  assert.equal(html.match(/<code>src\/a\.ts<\/code>/g).length, 1);
  assert.match(html, /aria-label="Workspace diff"/);
  assert.match(html, /Only part of the changes is shown\./);
  assert.match(
    html,
    /npm run build[\s\S]*Doesn’t count[\s\S]*npm run lint[\s\S]*Failed \(exit 2\)[\s\S]*npm test[\s\S]*Passed/,
  );
});
