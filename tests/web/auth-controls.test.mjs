import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const stubs = {
  '../../shared/api/runtime': 'export const api = async () => ({});',
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/providers/AuthControls.tsx', import.meta.url),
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
const { AuthControls } = await import(url(js));
const render = (auth) => renderToStaticMarkup(createElement(AuthControls, { state: { auth } }));
const buttons = (html) => [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);

test('the subscription offers only the action that applies', () => {
  assert.deepEqual(buttons(render({ connected: false, device: { state: 'idle' } })), ['Sign in']);
  assert.deepEqual(buttons(render({ connected: true, device: { state: 'complete' } })), [
    'Disconnect',
  ]);
  const waiting = render({
    connected: false,
    device: {
      state: 'waiting',
      userCode: 'ABCD-1234',
      verificationUri: 'https://auth.openai.com/device',
    },
  });
  assert.deepEqual(buttons(waiting), ['Cancel sign-in']);
  assert.match(waiting, /href="https:\/\/auth\.openai\.com\/device"/);
  assert.match(waiting, /<strong>ABCD-1234<\/strong>/);
});

test('a device link from anywhere else is not offered as a link', () => {
  const html = render({
    connected: false,
    device: { state: 'waiting', userCode: 'X', verificationUri: 'https://example.com/device' },
  });
  assert.doesNotMatch(html, /href=/);
  assert.match(html, /the OpenAI device login page/);
});
