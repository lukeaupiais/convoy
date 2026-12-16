import { LEARN_NOTE } from '../../apps/daemon/src/modules/agents/index.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepMessage } from '../../apps/daemon/src/control-plane/step-message.mjs';

test('a run’s first agent step starts with the ticket, then what the step asks', () => {
  assert.equal(
    stepMessage({
      prompt: 'Write a plan.',
      ticket: { id: 4, title: 'Fix flaky checkout test', description: ' Waits 2s for the iframe. ' },
    }),
    'CVY-4 Fix flaky checkout test\n\nWaits 2s for the iframe.\n\nWrite a plan.',
  );
  assert.equal(stepMessage({ prompt: 'Write a plan.', ticket: { id: 5, title: 'Cache list' } }), 'CVY-5 Cache list\n\nWrite a plan.');
});

test('a later step reads the handoff as words, never as the submission’s JSON', () => {
  const message = stepMessage({
    prompt: 'Implement the plan.',
    ticket: { id: 4, title: 'Fix flaky checkout test' },
    previous: {
      nodeId: 'bcbde3ad',
      instance: 'one',
      step: 'Plan ticket',
      summary: 'Wait on the ready event.',
      artifacts: [{ id: 'a1', path: 'implementation-brief.md' }],
    },
    feedback: 'Keep the timeout as a fallback.',
  });
  assert.equal(
    message,
    'Implement the plan.\n\nFrom Plan ticket: Wait on the ready event.\nFiles: implementation-brief.md\n\nReview feedback: Keep the timeout as a fallback.\n\n' + LEARN_NOTE,
  );
  assert.doesNotMatch(message, /bcbde3ad|instance|\{/);
});
