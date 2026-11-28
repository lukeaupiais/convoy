import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/ticket-run-row.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { ticketRunRow } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('a run waiting on a person carries the one primary action', () => {
  assert.deepEqual(ticketRunRow('Decision required', 'waiting_gate'), {
    state: 'Waiting for your review',
    action: 'Review changes',
  });
  assert.equal(ticketRunRow('Answer required', 'running').action, 'Answer question');
  assert.equal(ticketRunRow('Permission required', 'running').action, 'Review request');
  assert.equal(ticketRunRow('Recovery required', 'running').action, 'Recover run');
});

test('a run that needs nobody has a plain state and no action', () => {
  assert.deepEqual(ticketRunRow(undefined, 'running'), { state: 'Running' });
  assert.deepEqual(ticketRunRow(undefined, 'completed'), { state: 'Done' });
  assert.deepEqual(ticketRunRow(undefined, 'failed'), { state: 'Failed' });
});
