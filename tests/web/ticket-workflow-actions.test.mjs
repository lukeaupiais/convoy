import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/workflow-actions.ts', import.meta.url),
  'utf8',
);
const js = ts
  .transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  .outputText.replace(
    "from '../workflows'",
    `from 'data:text/javascript;base64,${Buffer.from(
      'export const confirmCancelRun = async () => globalThis.confirmAnswer;',
    ).toString('base64')}'`,
  );
const { ticketWorkflowActions } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const session = { id: 's', flow: { instance: 'run-1' } };
const recorder = () => {
  const calls = [];
  return { calls, act: (action, input) => void calls.push([action, input]) };
};

test('a session without a run has no actions', () => {
  assert.deepEqual(
    ticketWorkflowActions({ id: 's' }, () => {}),
    {},
  );
});

test('actions send the run they belong to', () => {
  const { calls, act } = recorder();
  const actions = ticketWorkflowActions(session, act);
  actions.approveGate();
  actions.continueRun();
  actions.requestChanges('Tighten the copy');
  actions.answerQuestion('q1', 'send', { answer: 'yes' });
  actions.allowAlwaysTool('a1');
  assert.deepEqual(calls, [
    ['approveGate', { instance: 'run-1' }],
    ['continueWorkflow', { instance: 'run-1' }],
    ['requestChanges', { instance: 'run-1', feedback: 'Tighten the copy' }],
    ['answerQuestion', { questionId: 'q1', outcome: 'send', values: { answer: 'yes' } }],
    ['decide', { approvalId: 'a1', decision: 'allow_always' }],
  ]);
});

test('a custom request-changes handler replaces the default', () => {
  const { calls, act } = recorder();
  const seen = [];
  const actions = ticketWorkflowActions(session, act, { requestChanges: (f) => seen.push(f) });
  actions.requestChanges('Redo it');
  assert.deepEqual(seen, ['Redo it']);
  assert.deepEqual(calls, []);
});

test('cancel asks first and does nothing when declined', async () => {
  const { calls, act } = recorder();
  globalThis.confirmAnswer = false;
  const actions = ticketWorkflowActions(session, act);
  assert.equal(await actions.cancel(), false);
  assert.deepEqual(calls, []);
  globalThis.confirmAnswer = true;
  await actions.cancel();
  assert.deepEqual(calls, [['cancelWorkflow', undefined]]);
  delete globalThis.confirmAnswer;
});
