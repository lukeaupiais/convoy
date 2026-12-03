import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/run-steps.ts', import.meta.url),
  'utf8',
);
const { runSteps, formatDuration, stepLog, formatLogTime } = await import(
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

test('each step has its own log: prompt, replies, tools, approvals, checks and failures', () => {
  const events = [
    { type: 'step_activated', at: at(0) },
    { type: 'user', at: at(1), text: 'Plan the work.' },
    { type: 'assistant', at: at(2), text: 'Writing the brief.' },
    { type: 'tool_requested', at: at(3), tool: 'write_file', args: { path: 'brief.md' } },
    { type: 'approval_requested', at: at(3) },
    { type: 'approval_decision', at: at(30), allow: true },
    { type: 'tool_result', at: at(31), tool: 'write_file', output: { error: 'File changed' } },
    { type: 'tool_requested', at: at(32), tool: 'submit_step', args: {} },
    { type: 'step_submitted', at: at(40), summary: 'Brief written.' },
    { type: 'user', at: at(41), text: 'Implement it.' },
    { type: 'interrupted', at: at(90), message: 'Daemon restarted.' },
  ];
  const checks = [{ command: 'npm test', code: 1, output: 'ok 1\nnot ok 2\n', at: at(80) }];
  const plan = stepLog({ events, checks }, { from: Date.parse(at(0)), to: Date.parse(at(40)) });
  assert.deepEqual(
    plan.map((line) => [formatLogTime(line.offset), line.kind, line.label, line.text]),
    [
      ['0:01', 'prompt', undefined, 'Plan the work.'],
      ['0:02', 'agent', undefined, 'Writing the brief.'],
      ['0:03', 'tool', 'write_file', 'brief.md'],
      ['0:03', 'note', undefined, 'Waiting for approval'],
      ['0:30', 'note', undefined, 'Allowed'],
      ['0:31', 'error', 'write_file', 'File changed'],
      ['0:40', 'note', 'Submitted', 'Brief written.'],
    ],
  );
  const implement = stepLog({ events, checks }, { from: Date.parse(at(40)) });
  assert.deepEqual(
    implement.map((line) => [line.kind, line.text]),
    [
      ['prompt', 'Implement it.'],
      ['tool', 'npm test'],
      ['error', 'ok 1\nnot ok 2'],
      ['error', 'Daemon restarted.'],
    ],
  );
  assert.deepEqual(stepLog({ events }, {}), []);
});

test('log times read like a CI log', () => {
  assert.equal(formatLogTime(4_000), '0:04');
  assert.equal(formatLogTime(750_000), '12:30');
  assert.equal(formatLogTime(18 * 3_600_000), '18h');
});

test('a finished step knows when it began and ended, a running one only when it began', () => {
  const steps = runSteps(
    session({
      nodeId: 'approve',
      status: 'running',
      history: [{ nodeId: 'plan', outcome: 'success', at: at(10) }],
    }),
    start,
    Date.parse(at(25)),
  );
  assert.deepEqual(
    steps.map((step) => [step.from, step.to]),
    [
      [Date.parse(start), Date.parse(at(10))],
      [Date.parse(at(10)), undefined],
      [undefined, undefined],
    ],
  );
});

test('a run that needs recovery shows its current step failed, not running', () => {
  const flow = { nodeId: 'plan', status: 'awaiting_submission', history: [] };
  assert.equal(runSteps(session(flow), start, Date.parse(at(5)))[0].state, 'running');
  assert.equal(runSteps(session(flow), start, Date.parse(at(5)), true)[0].state, 'failed');
});
