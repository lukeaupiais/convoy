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
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/projects/ExecutionProfileEditor.tsx', import.meta.url),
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
const { ExecutionProfileEditor } = await import(url(js));
const envelope = (isolation, workspace, network) => ({
  isolation,
  filesystem: { workspace },
  network: { mode: network },
});
const state = {
  executionProfiles: [
    {
      id: 'ask',
      name: 'Ask first',
      envelope: envelope('sandbox', 'read-write', 'allowlist'),
      approval: { reviewer: 'user' },
    },
    {
      id: 'trusted',
      name: 'Trusted computer',
      envelope: envelope('host', 'host', 'host'),
      approval: { reviewer: 'none' },
    },
    {
      id: 'chat',
      name: 'Chat only',
      envelope: envelope('none', 'none', 'none'),
      approval: { reviewer: 'policy' },
    },
  ],
};
const render = (executionProfile, ticket = false) =>
  renderToStaticMarkup(
    createElement(ExecutionProfileEditor, {
      state,
      target: { id: ticket ? 7 : 'proj', revision: 1, executionProfile },
      ticket,
    }),
  );

test('a sandboxed profile describes file and internet access and who approves', () => {
  const html = render('ask');
  assert.match(
    html,
    /Can read and edit project files\. Internet access to approved sites only\. You approve risky steps\./,
  );
  assert.doesNotMatch(html, /Project default/);
  assert.match(html, /Save permissions/);
});

test('a project with no profile starts on the ask profile', () => {
  assert.match(render(undefined), /You approve risky steps\./);
});

test('a host profile says it runs with the user’s own access', () => {
  assert.match(
    render('trusted'),
    /Runs directly on a trusted computer, with the access of the user running it\. Nothing is reviewed\./,
  );
});

test('a profile with no isolation says agents can’t run anything', () => {
  assert.match(
    render('chat'),
    /Agents can’t run anything\. Risky steps are checked automatically\./,
  );
});

test('a ticket follows the project default with no description', () => {
  const html = render(undefined, true);
  assert.match(html, /<option value="inherit"[^>]*>Project default</);
  assert.doesNotMatch(html, /class="muted"/);
});
