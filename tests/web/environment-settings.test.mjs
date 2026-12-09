import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = async (path) =>
  ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
const react = import.meta.resolve('react');
const imports = {
  './SkillDirectories': stub('export const SkillDirectories = () => null;'),
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  '../../shared/ui/Select': stub(
    `import { createElement } from '${react}'; export const Select = (props) => createElement('select', props);`,
  ),
  '../../shared/lib/time': stub('export const formatDateTime = () => "Nov 30, 2026, 3:00 PM";'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/lib/number': stub(await transpile('../../apps/web/src/shared/lib/number.ts')),
  '../../shared/lib/list': stub(await transpile('../../apps/web/src/shared/lib/list.ts')),
};
const js = (await transpile('../../apps/web/src/features/runners/EnvironmentSettings.tsx'))
  .replace(/import ['"]\.\/environment-settings\.css['"];\n/, '')
  .replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { EnvironmentSettings } = await import(stub(js));

const environment = {
  id: 'env_1',
  revision: 1,
  name: 'Build box',
  kind: 'ssh',
  host: 'build',
  load: 0,
  maxConcurrent: 4,
  tags: [],
  enabled: true,
};
const runner = (id, environmentId, accessMode = 'contained') => ({
  id,
  revision: 1,
  name: `Runner ${id}`,
  environmentId,
  repository: '/srv/app',
  accessMode,
  capabilities: { tools: ['git'] },
  checkedAt: '2026-11-30T15:00:00Z',
  load: 0,
  maxConcurrent: 2,
  online: true,
  tags: [],
  projectIds: [],
  enabled: true,
});
const render = (state) =>
  renderToStaticMarkup(
    createElement(EnvironmentSettings, {
      state: {
        environments: [],
        runners: [],
        runnerPools: [],
        projects: [],
        scheduler: { maxConcurrent: 4 },
        ...state,
      },
    }),
  );

test('an empty setup explains environments, runners and pools', () => {
  const html = render({});
  assert.match(html, /No environments yet\./);
  assert.match(html, /No runners yet\./);
  assert.match(html, /No pools yet\./);
});

test('a runner’s access reads in the picker’s words, with no ids shown', () => {
  const html = render({
    environments: [environment],
    runners: [runner('run_1', 'env_1', 'trusted')],
  });
  assert.match(html, /\/srv\/app · Full computer access · git/);
  assert.doesNotMatch(html, /Trusted host|Contained workspace/);
  assert.doesNotMatch(html, />env_1<|>run_1<|Runner ID|Environment ID/);
});

test('a missing environment and a one-runner pool read plainly', () => {
  const html = render({
    runners: [runner('run_1', 'env_gone')],
    runnerPools: [{ id: 'pool_1', revision: 1, name: 'Build pool', runnerIds: ['run_1'] }],
  });
  assert.match(
    html,
    /Runner run_1<\/span><span class="environment-row-meta">Unavailable environment · 0 of 2 running · online/,
  );
  assert.match(html, /Build pool<\/span><span class="environment-row-meta">1 runner</);
});

test('add forms stay closed behind their heading links, and capacity is one row', () => {
  const html = render({});
  assert.match(html, /Add environment<\/button>/);
  assert.match(html, /Connect over SSH<\/button><button[^>]*>Add runner<\/button>/);
  assert.doesNotMatch(html, /Check and add runner|Save capacity|Save pool/);
  assert.match(html, /<span>Most runs at once<\/span>/);
});
