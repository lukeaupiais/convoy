import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const stubs = {
  '../../shared/api/runtime': 'export const command = async () => ({ result: {} });',
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/library/SkillSaveRecovery.tsx', import.meta.url),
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
const { SkillSaveRecovery } = await import(url(js));
const render = (disabled = false) =>
  renderToStaticMarkup(
    createElement(SkillSaveRecovery, {
      target: {},
      disabled,
      onResolved: () => {},
      onError: () => {},
    }),
  );

test('an unconfirmed save asks you to check before trying again', () => {
  const html = render();
  assert.match(html, /Not sure the save went through\. Check before trying again\./);
  assert.match(html, /<button type="button" class="secondary">Check save<\/button>/);
  assert.doesNotMatch(html, /Keep what’s there now/);
});

test('checking is unavailable while the editor is busy', () => {
  assert.match(render(true), /<button[^>]*disabled=""[^>]*>Check save<\/button>/);
});
