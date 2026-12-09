import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const module = (code) => `'data:text/javascript;base64,${Buffer.from(code).toString('base64')}'`;
const compile = async (path) =>
  ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
const workTypes = (await compile('../../apps/web/src/shared/lib/work-types.ts')).replace(
  /^import[\s\S]*?;\n/gm,
  '',
);
const source = (await compile('../../apps/web/src/features/projects/ProjectWorkTypes.tsx'))
  .replace(/import ['"]\.\/project-work-types\.css['"];\n/, '')
  .replace(
    /from ['"][./]+shared\/api\/runtime['"]/,
    `from ${module('export const command = async () => {};')}`,
  )
  .replace(
    /from ['"][./]+shared\/ui\/Menu['"]/,
    `from ${module("import { jsx } from '" + import.meta.resolve('react/jsx-runtime') + "'; export const Menu = ({ label, trigger, children }) => jsx('div', { 'data-menu': label, children: [trigger, children] });")}`,
  )
  .replace(
    /from ['"][./]+shared\/ui\/WorkTypeIcon['"]/,
    `from ${module("import { jsx } from '" + import.meta.resolve('react/jsx-runtime') + "'; export const WorkTypeIcon = ({ type }) => jsx('i', { className: 'icon-' + type.icon + ' ' + type.color });")}`,
  )
  .replace(/from ['"][./]+shared\/lib\/work-types['"]/, `from ${module(workTypes)}`)
  .replace(
    /from ['"][./]+shared\/lib\/error['"]/,
    `from ${module('export const errorMessage = (e) => String(e);')}`,
  )
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { ProjectWorkTypes } = await import(
  'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
);

const project = { id: 'p' };
const page = (tickets = []) =>
  renderToStaticMarkup(
    createElement(ProjectWorkTypes, { project, state: { projects: [project], tickets } }),
  );

test('each work type is one row: icon picker, name in place, ticket count and a menu', () => {
  const html = page([{ projectId: 'p', workType: 'epic' }, { projectId: 'p' }, { projectId: 'p' }]);
  assert.match(html, /<input class="work-type-name" aria-label="Epic name"[^>]*value="Epic"/);
  assert.match(html, /data-menu="Epic icon and colour"/);
  assert.match(html, /Top level<\/span><span class="work-type-count">1 ticket<\/span>/);
  assert.match(html, /aria-label="Task name"[\s\S]*?2 tickets/);
  assert.doesNotMatch(html, /Save work types/);
});

test('a type in use cannot be deleted, and a top-level type can be made ordinary', () => {
  const html = page([{ projectId: 'p', workType: 'bug' }]);
  assert.match(
    html,
    /title="Tickets use this type\. Change their type first\." disabled="">Delete/,
  );
  assert.match(html, /data-menu="Epic actions"[\s\S]*?Not top level/);
  assert.match(html, /data-menu="Bug actions"[\s\S]*?Make top level/);
});
