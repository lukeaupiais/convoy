import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const options = {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
  },
};
const sharedLib = async (name) =>
  ts.transpileModule(
    await readFile(new URL(`../../apps/web/src/shared/lib/${name}.ts`, import.meta.url), 'utf8'),
    options,
  ).outputText;
const stubs = {
  '../../shared/lib/humanize': await sharedLib('humanize'),
  '../../shared/lib/display-value': await sharedLib('display-value'),
  './workflow-codec':
    "export const kindLabels = { agent: 'Agent', action: 'Action' }; export const operationLabels = { inspect_changes: 'Review changes' };",
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/workflows/WorkflowReferenceView.tsx', import.meta.url),
      'utf8',
    ),
    options,
  )
  .outputText.replace(/import ['"][^'"]+\.css['"];/g, '')
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(/from ['"](\.\.?\/[^'"]+)['"]/g, (match, path) =>
    path in stubs ? `from '${url(stubs[path])}'` : match,
  );
const { WorkflowReferenceView } = await import(url(js));

const workflow = {
  id: 'wf',
  version: 2,
  name: 'Ship a fix',
  entryNode: 'build',
  nodes: [
    { id: 'build', name: 'Build it', kind: 'agent', prompt: 'Fix the bug' },
    { id: 'review', name: 'Check it', kind: 'action', operation: 'inspect_changes' },
  ],
  edges: [
    { id: 'e1', from: 'build', to: 'review', outcome: 'changes_requested' },
    { id: 'e2', from: 'review', to: 'gone', outcome: 'success' },
  ],
};
const rule = {
  id: 'rule',
  name: 'Start on bugs',
  projectId: 'p1',
  revision: 1,
  enabled: true,
  when: { event: 'ticket_moved' },
  if: [
    { field: 'workType', operator: 'equals', value: 'bug' },
    { field: 'urgent', operator: 'notEquals', value: true },
    { field: 'toColumnId', operator: 'exists' },
  ],
  then: { workflowId: 'wf', workflowVersion: 2 },
};
const state = {
  workflows: [workflow],
  automations: [rule],
  projects: [{ id: 'p1', name: 'Convoy' }],
  automationCapabilities: { events: [] },
};
const render = (reference) =>
  renderToStaticMarkup(
    createElement(WorkflowReferenceView, {
      state,
      reference: { workflowId: 'wf', workflowVersion: 2, ...reference },
      onBack: () => {},
    }),
  );

test('steps use the editor names and routes read as words', () => {
  const html = render({ nodeId: 'review' });
  assert.match(html, /<h3>Build it<\/h3><p>Agent · First step<\/p>/);
  assert.match(html, /<p>Review changes<\/p>/);
  assert.match(html, /Changes requested → Check it/);
  assert.match(html, /Success → Step/);
  assert.doesNotMatch(html, /gone|inspect_changes/);
});

test('automation conditions read as sentences', () => {
  const html = render({ ruleId: 'rule', ruleRevision: 1 });
  assert.match(html, /If Work type is bug/);
  assert.match(html, /If Urgent is not Yes/);
  assert.match(html, /If To column ID is set<\/p>/);
  assert.match(html, /Ticket moved → Ship a fix/);
  assert.doesNotMatch(html, /undefined|= /);
});

test('a missing workflow says so', () => {
  assert.match(render({ workflowVersion: 9 }), /Workflow unavailable/);
});
