import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const load = async (path) =>
  ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
const dataUrl = (js) => `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`;
const models = dataUrl(await load('../../apps/web/src/shared/lib/models.ts'));
const { delegation, delegationHint, startColumn } = await import(
  dataUrl(
    (await load('../../apps/web/src/features/tickets/delegate.ts')).replace(
      "'../../shared/lib/models'",
      `'${models}'`,
    ),
  )
);

const delivery = {
  id: 'delivery',
  name: 'Team delivery',
  version: 2,
  organizationId: 'org',
  nodes: [{ id: 'plan', kind: 'agent', artifact: { path: 'brief.md' } }],
};
const state = (overrides = {}) => ({
  auth: { connected: false },
  models: [],
  modelRoutes: [{ id: 'demo', name: 'Demo', state: 'active', candidates: [{ connectionId: 'c' }] }],
  providerConnections: [{ id: 'c', state: 'ready', credentialRef: { kind: 'external' } }],
  projects: [{ id: 'p', organizationId: 'org', placement: { mode: 'pinned', runnerId: 'r' } }],
  runners: [{ id: 'r', name: 'This computer' }],
  runnerPools: [],
  workflows: [{ ...delivery, version: 1 }, delivery],
  defaultWorkflowIds: { organizations: {}, projects: { p: 'delivery' } },
  ...overrides,
});

test('an agent runs the latest default workflow on the project runner', () => {
  const plan = delegation(state(), { projectId: 'p' });
  assert.equal(plan.workflow.version, 2);
  assert.equal(plan.model, 'demo');
  assert.deepEqual(plan.missing, []);
  assert.equal(delegationHint(plan), 'Starts Team delivery on This computer');
});

test('what is missing is listed in the order to set it up', () => {
  const plan = delegation(
    state({
      providerConnections: [],
      projects: [{ id: 'p', organizationId: 'org', placement: { mode: 'none' } }],
      workflows: [],
    }),
    { projectId: 'p' },
  );
  assert.deepEqual(plan.missing, ['model', 'runner', 'workflow']);
  assert.equal(delegationHint(plan), 'Needs setting up first');
});

test('a workflow that needs no copy of the code runs without a runner', () => {
  const plan = delegation(
    state({
      projects: [{ id: 'p', organizationId: 'org', placement: { mode: 'none' } }],
      workflows: [{ ...delivery, nodes: [{ id: 'ask', kind: 'agent' }] }],
    }),
    { projectId: 'p' },
  );
  assert.deepEqual(plan.missing, []);
  assert.equal(delegationHint(plan), 'Starts Team delivery');
});

test('starting moves a ticket forward to In progress, never back', () => {
  const board = {
    columns: ['Backlog', 'Ready', 'In progress', 'In review'].map((name) => ({
      id: name,
      name,
      value: name,
    })),
  };
  assert.equal(startColumn(board, 'Ready')?.id, 'In progress');
  assert.equal(startColumn(board, 'In progress'), undefined);
  assert.equal(startColumn(board, 'In review'), undefined);
  assert.equal(startColumn({ columns: board.columns.slice(0, 2) }, 'Backlog'), undefined);
});
