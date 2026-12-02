import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const react = import.meta.resolve('react');
const imports = {
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  './ExtensionSettings': stub('export const ExtensionSettings = () => null;'),
  './GithubSettings': stub('export const GithubSettings = () => null;'),
  '../../shared/ui/Select': stub(
    `import { createElement } from '${react}'; export const Select = (props) => createElement('select', props);`,
  ),
  '../../shared/lib/time': stub('export const formatDateTime = () => "Nov 30, 2026, 3:00 PM";'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/ui/ConfirmDialog': stub('export const confirmAction = async () => true;'),
  '../../shared/lib/number': stub(
    'export const countLabel = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;',
  ),
};
const source = await readFile(
  new URL('../../apps/web/src/features/integrations/IntegrationSettings.tsx', import.meta.url),
  'utf8',
);
const js = ts
  .transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  .outputText.replace(/import '\.\/integrations\.css';/, '')
  .replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { IntegrationSettings } = await import(stub(js));

const render = (state) =>
  renderToStaticMarkup(
    createElement(IntegrationSettings, {
      state: {
        projects: [{ id: 'p1', name: 'Support', organizationId: 'org' }],
        tickets: [],
        boards: [],
        ticketConnections: [],
        ticketImportBindings: [],
        ...state,
      },
    }),
  );

test('without ticket sources, the page explains how to add one', () => {
  const html = render({});
  assert.match(html, /No ticket sources yet\. Add Linear or a custom source/);
  assert.match(html, /Add Linear/);
  assert.match(html, /Add custom ticket source/);
});

test('a Linear connection shows its name and leaves out other organizations', () => {
  const html = render({
    ticketConnections: [
      {
        id: 'c1',
        revision: 1,
        organizationId: 'org',
        provider: 'linear',
        name: 'Product team',
        teamId: 'team',
        credentialEnv: 'CONVOY_LINEAR_TOKEN_MAIN',
        enabled: true,
      },
      {
        id: 'c2',
        revision: 1,
        organizationId: 'other',
        provider: 'linear',
        name: 'Someone else',
        teamId: 'team',
        credentialEnv: 'CONVOY_LINEAR_TOKEN_MAIN',
        enabled: true,
      },
    ],
  });
  assert.match(html, /Product team/);
  assert.doesNotMatch(html, /Someone else/);
  assert.doesNotMatch(html, /No ticket sources yet/);
  assert.match(html, /aria-expanded="false"[^>]*>Edit</);
});
