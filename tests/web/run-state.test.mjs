import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const js = ts.transpileModule(
  await readFile(new URL('../../apps/web/src/shared/lib/run-state.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const { sessionRunWord, workflowRunWord, runTone } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('one run has one word: a step without its result failed, a waiting step needs you', () => {
  assert.equal(sessionRunWord({ status: 'awaiting_submission' }), 'Failed');
  assert.equal(sessionRunWord({ status: 'running', flow: { status: 'failed' } }), 'Failed');
  assert.equal(
    sessionRunWord({ status: 'running', flow: { status: 'waiting_gate' } }),
    'Needs you',
  );
  assert.equal(sessionRunWord({ status: 'awaiting_continue' }), 'Needs you');
  assert.equal(sessionRunWord({ status: 'running', pending: { id: 'p' } }), 'Needs you');
  assert.equal(
    sessionRunWord({ status: 'running', assignment: { state: 'uncertain' } }),
    'Needs you',
  );
  assert.equal(sessionRunWord({ status: 'running' }), 'Working');
  assert.equal(sessionRunWord({ status: 'idle', flow: { status: 'completed' } }), 'Done');
  assert.equal(sessionRunWord({ status: 'cancelled', flow: { status: 'cancelled' } }), 'Cancelled');
});

test('a step waiting for a runner is queued, unless a runner needs setting up', () => {
  assert.equal(sessionRunWord({ status: 'queued' }), 'Queued');
  assert.equal(sessionRunWord({ status: 'paused', queueReason: 'Demo app is busy.' }), 'Queued');
  assert.equal(sessionRunWord({ status: 'paused' }), 'Paused');
  assert.equal(
    sessionRunWord({
      status: 'paused',
      queueReason: 'Verify needs Docker on Demo app.',
      queueSetup: { runnerId: 'r' },
    }),
    'Needs you',
  );
});

test('a reply in a plain chat is done; a ticket run waiting on review needs you', () => {
  assert.equal(sessionRunWord({ status: 'awaiting_review' }), 'Done');
  assert.equal(sessionRunWord({ status: 'awaiting_review', activeTicketId: 4 }), 'Needs you');
});

test('a workflow run uses the same words, and a decision for someone else waits', () => {
  assert.equal(workflowRunWord({ status: 'waiting_gate' }), 'Needs you');
  assert.equal(
    workflowRunWord({ status: 'waiting_gate', humanTaskReviewerEligible: false }),
    'Waiting for review',
  );
  assert.equal(workflowRunWord({ status: 'interrupted' }), 'Failed');
  assert.equal(workflowRunWord({ status: 'ready' }), 'Queued');
  assert.equal(workflowRunWord({ status: 'completed' }), 'Done');
  assert.equal(runTone('Needs you'), 'attention');
  assert.equal(runTone('Failed'), 'failed');
});
