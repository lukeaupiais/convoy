import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const react = import.meta.resolve('react');
const imports = {
  '../../shared/api/runtime': stub('export const command = async () => ({ result: {} });'),
  './PlacementEditor': stub('export const PlacementEditor = () => null;'),
  './AgentAccessSettings': stub('export const AgentAccessSettings = () => null;'),
  './ProjectMemorySettings': stub('export const ProjectMemorySettings = () => null;'),
  './ProjectFilesSettings': stub('export const ProjectFilesSettings = () => null;'),
  '../../shared/ui/Select': stub(
    `import { createElement } from '${react}'; export const Select = (props) => createElement('select', props);`,
  ),
  '../library': stub(
    'export const InstructionSettings = () => null; export const ProjectAgentProfile = () => null;',
  ),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/projects/ProjectSettings.tsx', import.meta.url),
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
  .outputText.replace(/^import\s+['"][^'"]+\.css['"];?\s*$/gm, '')
  .replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { ProjectSettings } = await import(stub(js));

const project = {
  id: 'p1',
  name: 'Convoy',
  description: 'Ship it',
  revision: 3,
  placement: { mode: 'none' },
};
const definition = (projectId, id, version, name) => ({ projectId, id, version, name });
const render = (state, value = project) =>
  renderToStaticMarkup(
    createElement(ProjectSettings, {
      state: { runners: [], environments: [], ...state },
      project: value,
    }),
  );

test('the project settings start from the saved name and summary', () => {
  const html = render({});
  assert.match(html, /<input maxLength="100" required="" value="Convoy"\/>/);
  assert.match(html, />Ship it<\/textarea>/);
});

test('the code folder shows where agents work, or that there is none yet', () => {
  assert.match(render({}), /None yet/);
  const html = render(
    {
      runners: [
        { id: 'r1', name: 'convoy', repository: '/code/convoy', environmentId: 'e1', online: true },
      ],
      environments: [{ id: 'e1', name: 'Local machine' }],
    },
    { ...project, placement: { mode: 'pinned', runnerId: 'r1' } },
  );
  assert.match(html, /<code>\/code\/convoy<\/code><small>Local machine<\/small>/);
});

test('only this project’s check environments can be chosen, by name and version', () => {
  const html = render({
    runtimeDefinitions: [
      definition('p1', 'node', 1, 'Node'),
      definition('p1', 'node', 2, 'Node'),
      definition('p2', 'python', 1, 'Python'),
    ],
  });
  const options = [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [
    m[1],
    m[2],
  ]);
  assert.deepEqual(options, [
    ['', 'None'],
    ['node@1', 'Node · v1'],
    ['node@2', 'Node · v2'],
  ]);
});

test('the chosen check environment is preselected', () => {
  const html = render(
    { runtimeDefinitions: [definition('p1', 'node', 2, 'Node')] },
    { ...project, runtime: { id: 'node', version: 2 } },
  );
  assert.match(html, /<option value="node@2" selected="">Node · v2<\/option>/);
});
