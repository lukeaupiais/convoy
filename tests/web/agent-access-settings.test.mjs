import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const compile = async (path, imports) =>
  ts
    .transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    })
    .outputText.replace(/^import\s+['"][^'"]+\.css['"];?\s*$/gm, '')
    .replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
      imports[name]
        ? `from '${imports[name]}'`
        : ['react', 'react/jsx-runtime', 'lucide-react'].includes(name)
          ? `from '${import.meta.resolve(name)}'`
          : match,
    );
const react = import.meta.resolve('react');
const access = stub(await compile('../../apps/web/src/shared/lib/agent-access.ts', {}));
const { AgentAccessSettings } = await import(
  stub(
    await compile('../../apps/web/src/features/projects/AgentAccessSettings.tsx', {
      '../../shared/api/runtime': stub('export const command = async () => ({ result: {} });'),
      '../../shared/ui/Select': stub(
        `import { createElement } from '${react}'; export const Select = (props) => createElement('select', props);`,
      ),
      '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
      '../../shared/lib/agent-access': access,
    }),
  )
);
const { accessOf } = await import(access);

const render = (project) =>
  renderToStaticMarkup(
    createElement(AgentAccessSettings, { project: { id: 'p', revision: 1, ...project } }),
  );

test('named profiles read as the three settings', () => {
  assert.deepEqual(accessOf('ask'), { files: 'edit', internet: 'off', approvals: 'ask' });
  assert.deepEqual(accessOf('full-access'), {
    files: 'computer',
    internet: 'on',
    approvals: 'never',
  });
  assert.deepEqual(accessOf('edit/sites/auto'), {
    files: 'edit',
    internet: 'sites',
    approvals: 'auto',
  });
});

test('defaults above the limit cannot be chosen, and approved sites can be removed', () => {
  const html = render({
    executionProfile: 'edit/sites/ask',
    agentAccessLimit: { files: 'edit', internet: 'sites', approvals: 'auto' },
    approvedSites: ['registry.npmjs.org'],
  });
  assert.match(
    html,
    /aria-label="Internet default"><option value="off">Off<\/option><option value="sites" selected="">/,
  );
  assert.match(html, /<option value="computer" disabled="">Whole computer<\/option>/);
  assert.match(html, /<option value="never" disabled="">Never ask<\/option>/);
  assert.match(
    html,
    /aria-label="Files limit"><option value="read">Read only<\/option><option value="edit" selected="">/,
  );
  assert.match(
    html,
    /<code>registry\.npmjs\.org<\/code><button[^>]*aria-label="Remove registry\.npmjs\.org"/,
  );
});

test('without a limit every default can be chosen', () => {
  const html = render({ executionProfile: 'ask' });
  assert.doesNotMatch(html, /<option[^>]*disabled=""/);
  assert.doesNotMatch(html, /<ul/);
});
