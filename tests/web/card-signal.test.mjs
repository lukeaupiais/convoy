import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/board/card-signal.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { cardSignal } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('a card asks for the person only when its run waits on them', () => {
  assert.deepEqual(cardSignal({ executionStatus: 'waiting_gate' }), {
    text: 'Needs your review',
    tone: 'attention',
  });
  assert.equal(cardSignal({ executionStatus: 'awaiting_review' }).text, 'Needs your review');
  assert.equal(cardSignal({ executionStatus: 'waiting_question' }).text, 'Needs your answer');
  assert.equal(cardSignal({ executionStatus: 'waiting_approval' }).text, 'Needs your permission');
});

test('failures show as a single danger signal', () => {
  assert.equal(cardSignal({ executionStatus: 'failed' }).text, 'Run failed');
  assert.equal(cardSignal({ executionStatus: 'interrupted' }).text, 'Run stopped');
  assert.equal(cardSignal({ externalLinks: [{ syncState: 'error' }] }).text, 'Sync failed');
  assert.equal(
    cardSignal({ externalPublish: { state: 'pending' } }).text,
    'Publishing needs review',
  );
});

test('a run waiting on the person outranks a sync problem', () => {
  assert.equal(
    cardSignal({ executionStatus: 'waiting_gate', externalLinks: [{ syncState: 'error' }] }).text,
    'Needs your review',
  );
});

test('running, idle or accepted tickets have no signal', () => {
  for (const executionStatus of ['running', 'idle', 'accepted', undefined])
    assert.equal(cardSignal({ executionStatus }), null);
});
