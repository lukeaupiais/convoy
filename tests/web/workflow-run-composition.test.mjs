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
  '../../shared/lib/time': 'export const formatDateTime = (value) => value;',
  '../../shared/lib/humanize': await sharedLib('humanize'),
  '../../shared/lib/display-value': await sharedLib('display-value'),
  '../../shared/lib/number': await sharedLib('number'),
  './workflow-interaction':
    "export const workflowStatusLabel = (s) => ({ running: 'Running', completed: 'Done', failed: 'Failed' })[s] ?? s;",
  './workflow-codec':
    "export const kindLabels = { child: 'Child workflow', parallel: 'Parallel workflows', map: 'Map workflow' };",
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/workflows/WorkflowRunComposition.tsx', import.meta.url),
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
const { WorkflowRunComposition } = await import(url(js));

const digest = 'd'.repeat(64);
const slot = (slotId, workflowId, status) => ({
  slotId,
  runId: `run-${slotId}`,
  status,
  childRunCreated: true,
  workflowId,
  workflowVersion: 1,
  inputDigest: digest,
  outputDigest: digest,
  effectKey: 'effect-key-1',
});
const run = {
  id: 'parent',
  compositions: [
    {
      nodeId: 'fanout',
      instance: 'i1',
      kind: 'parallel',
      status: 'running',
      join: 'first_success',
      winnerSlotId: 'b',
      forwardOutcome: { trigger: 'failure', status: 'failed', at: '2026-11-30' },
      compensationStatus: 'running',
      slots: [slot('a', 'wf-review', 'failed'), slot('b', 'wf-fix', 'completed')],
      compensations: [{ ...slot('c', 'wf-undo', 'running'), id: 'undo', trigger: 'failure' }],
      policy: {},
    },
  ],
};
const names = { 'wf-review': 'Review changes', 'wf-fix': 'Fix tests', 'wf-undo': 'Undo deploy' };
const render = (props = {}) =>
  renderToStaticMarkup(
    createElement(WorkflowRunComposition, {
      run,
      nodeLabel: () => 'Try fixes',
      workflowLabel: (id) => names[id],
      ...props,
    }),
  );

test('sub-runs are named by workflow and status, never by id or digest', () => {
  const html = render();
  assert.match(html, /<strong>Review changes<\/strong><span>Failed<\/span>/);
  assert.match(html, /<strong>Fix tests<\/strong><span>Done<\/span>/);
  assert.match(html, /First to succeed · Fix tests/);
  assert.match(html, /Passed to this run · Failed/);
  assert.match(html, /Compensation · Running/);
  assert.match(html, /Undo deploy<\/strong><span>After a failure · Running/);
  assert.doesNotMatch(html, /wf-|effect-key|ddddd/);
});

test('an unknown workflow reads as Workflow', () => {
  assert.match(render({ workflowLabel: undefined }), /<strong>Workflow<\/strong>/);
});
