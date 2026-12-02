import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/run-steps.ts', import.meta.url),
  'utf8',
);
const { runSteps, formatDuration } = await import(
  `data:text/javascript;base64,${Buffer.from(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText,
  ).toString('base64')}`
);

const workflow = {
  nodes: [
    { id: 'plan', name: 'Plan' },
    { id: 'approve', name: 'Approve plan' },
    { id: 'implement', name: 'Implement' },
  ],
};
const start = '2026-12-02T10:00:00Z';
const at = (seconds) => new Date(Date.parse(start) + seconds * 1000).toISOString();
const session = (flow, extra = {}) => ({ workflow, flow, pending: null, ...extra });

test('steps show done, waiting and still to come, with how long each took', () => {
  const steps = runSteps(
    session({
      status: 'waiting_gate',
      nodeId: 'approve',
      history: [{ nodeId: 'plan', outcome: 'success', at: at(72) }],
    }),
    start,
    Date.parse(at(252)),
  );
  assert.deepEqual(
    steps.map((step) => [step.name, step.state, step.duration]),
    [
      ['Plan', 'done', 72000],
      ['Approve plan', 'waiting', 180000],
      ['Implement', 'todo', undefined],
    ],
  );
});

test('a step that ran again shows its latest run, and a running step is not waiting', () => {
  const steps = runSteps(
    session({
      status: 'running',
      nodeId: 'plan',
      history: [
        { nodeId: 'plan', outcome: 'success', at: at(60) },
        { nodeId: 'approve', outcome: 'changes_requested', at: at(90) },
      ],
    }),
    start,
    Date.parse(at(100)),
  );
  assert.deepEqual(
    steps.map((step) => step.state),
    ['running', 'done', 'todo'],
  );
  assert.equal(steps[0].duration, 10000);
  assert.equal(steps[1].duration, 30000);
});

test('a tool waiting for permission makes the running step wait on you', () => {
  const steps = runSteps(
    session({ status: 'running', nodeId: 'plan', history: [] }, { pending: { id: 'a' } }),
    start,
    Date.parse(at(5)),
  );
  assert.equal(steps[0].state, 'waiting');
});

test('a failed run marks its step failed, and a finished run has no current step', () => {
  assert.equal(
    runSteps(session({ status: 'failed', nodeId: 'implement', history: [] }), start, 0)[2].state,
    'failed',
  );
  const done = runSteps(
    session({
      status: 'completed',
      nodeId: 'implement',
      history: ['plan', 'approve', 'implement'].map((nodeId, i) => ({
        nodeId,
        outcome: 'success',
        at: at(i + 1),
      })),
    }),
    start,
    0,
  );
  assert.deepEqual(
    done.map((step) => step.state),
    ['done', 'done', 'done'],
  );
});

test('durations read like a CI run', () => {
  assert.equal(formatDuration(45_000), '45s');
  assert.equal(formatDuration(192_000), '3m 12s');
  assert.equal(formatDuration(3_840_000), '1h 4m');
});
