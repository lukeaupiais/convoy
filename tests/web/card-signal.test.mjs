import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const compile = async (path) =>
  ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const runState = url(await compile('../../apps/web/src/shared/lib/run-state.ts'));
const { cardSignal, cardDot } = await import(
  url(
    (await compile('../../apps/web/src/features/board/card-signal.ts')).replace(
      "'../../shared/lib/run-state'",
      `'${runState}'`,
    ),
  )
);

test('a card says Needs you only when its run waits on the person', () => {
  for (const executionStatus of [
    'waiting_gate',
    'awaiting_review',
    'waiting_question',
    'waiting_approval',
    'awaiting_continue',
  ])
    assert.deepEqual(
      cardSignal({ id: 1, executionStatus }),
      { word: 'Needs you' },
      executionStatus,
    );
});

test('a run that went wrong says Failed, including a step that ended without its result', () => {
  for (const executionStatus of ['failed', 'interrupted', 'awaiting_submission'])
    assert.equal(cardSignal({ id: 1, executionStatus }).word, 'Failed', executionStatus);
});

test('the live session wins over the stored status, and its stuck reason is the tip', () => {
  const session = {
    status: 'paused',
    queueReason: 'Verify needs Docker on Demo app.',
    pendingQuestion: { id: 'q', question: 'Which branch?' },
    events: [],
  };
  assert.deepEqual(cardSignal({ id: 1, executionStatus: 'running' }, session), {
    word: 'Needs you',
    detail: 'Verify needs Docker on Demo app.',
  });
});

test('sync and publishing problems use the same two words', () => {
  assert.deepEqual(cardSignal({ id: 1, externalLinks: [{ syncState: 'error' }] }), {
    word: 'Failed',
    detail: 'Sync failed',
  });
  assert.deepEqual(cardSignal({ id: 1, externalPublish: { state: 'pending' } }), {
    word: 'Needs you',
    detail: 'Publishing needs review',
  });
});

test('working, queued, idle or done tickets stay quiet', () => {
  for (const executionStatus of ['running', 'queued', 'idle', 'completed', undefined])
    assert.equal(cardSignal({ id: 1, executionStatus }), null, String(executionStatus));
});

test('the avatar dot adds Working to the two signal words and stays empty otherwise', () => {
  assert.deepEqual(cardDot({ id: 1, executionStatus: 'running' }), { word: 'Working' });
  assert.deepEqual(cardDot({ id: 1, executionStatus: 'waiting_gate' }), { word: 'Needs you' });
  assert.equal(cardDot({ id: 1, executionStatus: 'completed' }), null);
  assert.equal(cardDot({ id: 1 }), null);
});
