import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/shared/ui/ConfirmDialog.tsx', import.meta.url),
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
  .outputText.replace(/import ['"][^'"]+\.css['"];/g, '')
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { ConfirmHost, confirmAction } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
);

test('the host renders a closed, labelled dialog until something asks', () => {
  const html = renderToStaticMarkup(createElement(ConfirmHost));
  assert.equal(
    html,
    '<dialog class="confirm-dialog" aria-labelledby="confirm-dialog-message"></dialog>',
  );
});

test('without a mounted host the browser prompt still guards the action', async () => {
  const asked = [];
  globalThis.window = { confirm: (message) => (asked.push(message), false) };
  try {
    assert.equal(await confirmAction('Delete this board?', { confirmLabel: 'Delete' }), false);
    assert.deepEqual(asked, ['Delete this board?']);
  } finally {
    delete globalThis.window;
  }
});
