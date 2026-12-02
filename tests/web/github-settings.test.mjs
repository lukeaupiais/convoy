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
  '../../shared/ui/ListInput': stub(
    `import { createElement } from '${react}'; export const ListInput = ({ value, onChange, ...props }) => createElement('input', { ...props, value: value.join(', '), readOnly: true });`,
  ),
  '../../shared/lib/time': stub('export const formatDateTime = () => "Dec 2, 2026, 10:00 AM";'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/ui/ConfirmDialog': stub('export const confirmAction = async () => true;'),
  '../../shared/lib/number': stub(
    'export const countLabel = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;',
  ),
};
const source = await readFile(
  new URL('../../apps/web/src/features/integrations/GithubSettings.tsx', import.meta.url),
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
  .outputText.replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { GithubSettings } = await import(stub(js));

const connection = {
  id: 'gh1',
  organizationId: 'org',
  name: 'Acme GitHub',
  repositories: ['acme/app', 'acme/web'],
  credentialEnv: 'CONVOY_GITHUB_TOKEN_ACME',
  enabled: true,
  revision: 1,
};
const render = (state) =>
  renderToStaticMarkup(
    createElement(GithubSettings, {
      organizationId: 'org',
      state: { githubConnections: [], pullRequests: [], ...state },
    }),
  );

test('without a connection, the page says what one is for', () => {
  const html = render({});
  assert.match(html, /No GitHub connections yet/);
  assert.match(html, /Add a GitHub connection/);
  assert.match(html, /CONVOY_GITHUB_TOKEN_MAIN/);
});

test('a connection shows its repositories, linked pull requests and sync state', () => {
  const html = render({
    githubConnections: [
      { ...connection, lastSyncedAt: '2026-12-02T10:00:00Z' },
      { ...connection, id: 'other', organizationId: 'elsewhere', name: 'Other org' },
    ],
    pullRequests: [{ connectionId: 'gh1' }, { connectionId: 'gh1' }],
  });
  assert.match(html, /Acme GitHub/);
  assert.doesNotMatch(html, /Other org/);
  assert.match(html, /acme\/app, acme\/web/);
  assert.match(html, /2 linked pull requests/);
  assert.match(html, /Synced Dec 2, 2026, 10:00 AM/);
});

test('a failed sync shows the error, and a connection that is off cannot sync', () => {
  const failed = render({
    githubConnections: [{ ...connection, lastError: 'GitHub rejected the credential.' }],
  });
  assert.match(failed, /Sync failed/);
  assert.match(failed, /role="alert"[^>]*>GitHub rejected the credential\./);
  const off = render({ githubConnections: [{ ...connection, enabled: false }] });
  assert.match(off, />Off</);
  assert.match(off, /<button[^>]*disabled=""[^>]*>Sync now/);
});
