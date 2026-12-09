import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const jsx = import.meta.resolve('react/jsx-runtime');
const stubs = {
  '../../shared/api/runtime': 'export const command = async () => ({ result: {} });',
  '../../shared/ui/Select': `import { jsx } from '${jsx}';
    export const Select = ({ children, ...props }) => jsx('select', { ...props, children });`,
  '../../shared/ui/ListInput': `import { jsx } from '${jsx}';
    export const ListInput = ({ value }) => jsx('input', { defaultValue: value.join(', ') });`,
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
  './code-folder':
    'export const folderRunners = (state) => state.runners; export const runnerFor = async () => "r";',
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/projects/PlacementEditor.tsx', import.meta.url),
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
const { PlacementEditor } = await import(url(js));
const state = {
  runners: [
    { id: 'r', name: 'convoy', environmentId: 'e', repository: '/code/convoy', online: true },
  ],
  environments: [{ id: 'e', name: 'My laptop' }],
  runnerPools: [{ id: 'p', name: 'Builders' }],
};
const render = (placement, ticket = false) =>
  renderToStaticMarkup(
    createElement(PlacementEditor, {
      state,
      target: { id: ticket ? 7 : 'proj', revision: 1, placement },
      ticket,
    }),
  );

test('text replies only hides every runner setting', () => {
  const html = render({ mode: 'none' });
  assert.match(html, /Text replies only/);
  assert.doesNotMatch(html, /Project default/);
  assert.doesNotMatch(html, /Runner labels|Runner must have|Preferred environment/);
});

test('a ticket can follow the project default', () => {
  assert.match(render({ mode: 'inherit' }, true), /<option value="inherit"[^>]*>Project default</);
});

test('a specific runner lists runners with their environment and the tools to require', () => {
  const html = render({ mode: 'pinned', runnerId: 'r' });
  assert.match(html, /convoy · My laptop/);
  assert.equal(html.match(/type="checkbox"/g).length, 12);
  assert.match(html, /Run commands/);
  assert.match(html, /Only runners with every label are used\./);
  assert.doesNotMatch(html, /Runner pool/);
});

test('a pool offers its pools and how to choose a runner', () => {
  const html = render({ mode: 'pool', poolId: 'p' });
  assert.match(html, /Builders/);
  assert.match(html, /Least busy/);
  assert.match(html, /Pool order/);
  assert.doesNotMatch(html, /Select runner/);
});

test('a project starts from its code folder, with the rest behind More options', () => {
  const html = render({ mode: 'pinned', runnerId: 'r' });
  assert.match(html, /<span>Code folder<\/span>/);
  assert.match(html, /<input aria-label="Code folder" [^>]*value="\/code\/convoy"/);
  assert.match(html, /Agents work on a copy of this folder on My laptop\./);
  assert.match(html, /<details class="disclosure settings-more"><summary>More options/);
});

test('a project without a folder says agents reply in text', () => {
  assert.match(render({ mode: 'none' }), /Agents reply in text until you choose a folder/);
});

test('a ticket keeps the full form without a code folder', () => {
  assert.doesNotMatch(render({ mode: 'inherit' }, true), /Code folder|More options/);
});
