import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/ticket-assignee.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { assigneeValue, parseAssignee, assigneeName, assigneeChoices, ticketAssignee } =
  await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const members = [{ userId: 'luke', displayName: 'Luke' }];

test('assignees round-trip through picker values', () => {
  for (const assignee of [null, { kind: 'user', id: 'luke' }, { kind: 'agent', name: 'Codex' }])
    assert.deepEqual(parseAssignee(assigneeValue(assignee)), assignee);
});

test('names read from members, agents or Unassigned', () => {
  assert.equal(assigneeName({ kind: 'user', id: 'luke' }, members), 'Luke');
  assert.equal(assigneeName({ kind: 'user', id: 'kai' }, members), 'Unavailable person');
  assert.equal(assigneeName({ kind: 'agent', name: 'Agility' }), 'Agility');
  assert.equal(assigneeName(null), 'Unassigned');
});

test('choices list people, then agents, and keep the current assignee', () => {
  const choices = assigneeChoices({ kind: 'agent', name: 'Agility' }, members);
  assert.deepEqual(choices[0], { value: 'user:luke', label: 'Luke', group: 'Person' });
  assert.ok(choices.some((choice) => choice.value === 'agent:Agility'));
  assert.ok(choices.at(-1).group === 'Agent');
  assert.ok(
    assigneeChoices({ kind: 'user', id: 'kai' }, members).some(
      (choice) => choice.value === 'user:kai' && choice.label === 'Unavailable person',
    ),
  );
});

test('an older ticket without an assignee reads it from the agent label', () => {
  assert.deepEqual(ticketAssignee({ agent: 'Agility' }), { kind: 'agent', name: 'Agility' });
  assert.equal(ticketAssignee({ agent: 'Unassigned' }), null);
  assert.equal(ticketAssignee({ agent: 'Agility', assignee: null }), null);
});
