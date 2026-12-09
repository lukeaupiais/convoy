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
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  '../../shared/ui/Select': stub(
    `import { createElement } from '${react}'; export const Select = (props) => createElement('select', props);`,
  ),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/lib/instruction-scope': stub(
    await transpile('../../apps/web/src/shared/lib/instruction-scope.ts'),
  ),
};
const js = (await transpile('../../apps/web/src/features/library/InstructionSettings.tsx'))
  .replace(/^import\s+['"][^'"]+\.css['"];?\s*$/gm, '')
  .replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { InstructionSettings } = await import(stub(js));

const instruction = (id, scope, target, name = 'AGENTS.md') => ({
  id,
  scope,
  target,
  name,
  version: 1,
  content: 'Be brief.',
});
const render = (state) =>
  renderToStaticMarkup(
    createElement(InstructionSettings, {
      state: { instructions: [], environments: [], ...state },
      projectId: 'p1',
    }),
  );

test('an empty project says so, beside New instruction', () => {
  const html = render({});
  assert.match(html, /No project instructions yet\./);
  assert.match(html, />New instruction<\/button>/);
});

test('only this project’s instructions are listed at first', () => {
  const html = render({
    instructions: [
      instruction('a', 'project', 'p1', 'Style guide'),
      instruction('b', 'project', 'p2', 'Other project'),
      instruction('c', 'organization', '', 'Company rules'),
    ],
  });
  assert.match(html, /<strong>Style guide<\/strong>/);
  assert.doesNotMatch(html, /Other project|Company rules/);
});

test('the scope picker uses the shared scope names', () => {
  const html = render({});
  const options = [...html.matchAll(/<option value="(\w+)"[^>]*>([^<]+)</g)].map((m) => [
    m[1],
    m[2],
  ]);
  assert.deepEqual(options, [
    ['organization', 'Organization'],
    ['user', 'User'],
    ['project', 'Project'],
    ['skill', 'Reusable skill'],
    ['environment', 'Environment'],
    ['task', 'Ticket'],
  ]);
});

test('a project instruction applies to this project without showing an id', () => {
  const html = render({ instructionOwners: { organizationId: 'org_123', userId: 'usr_456' } });
  assert.match(html, /Applies to <small>This project<\/small>/);
  assert.doesNotMatch(html, /org_123|usr_456/);
});
