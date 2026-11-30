import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/board/assignee-filter.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { matchesAssignee, assigneeLabel } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const mine = { assignee: { kind: 'user', id: 'luke' } };
const sams = { assignee: { kind: 'user', id: 'sam' } };
const agent = { assignee: { kind: 'agent', name: 'Codex' } };
const nobody = { assignee: null };
const legacy = { agent: 'Agility' };

test('each filter keeps only its kind of assignee', () => {
  const keep = (filter) =>
    [mine, sams, agent, nobody, legacy].filter((ticket) => matchesAssignee(ticket, filter, 'luke'));
  assert.equal(keep('all').length, 5);
  assert.deepEqual(keep('me'), [mine]);
  assert.deepEqual(keep('people'), [mine, sams]);
  assert.deepEqual(keep('agents'), [agent, legacy]);
  assert.deepEqual(keep('unassigned'), [nobody]);
});

test('cards name the assigned person, agent, or nobody', () => {
  const members = [
    { projectId: 'p1', userId: 'luke', displayName: 'Luke' },
    { projectId: 'p2', userId: 'sam', displayName: 'Sam elsewhere' },
  ];
  assert.equal(assigneeLabel({ ...mine, agent: 'Unassigned', projectId: 'p1' }, members), 'Luke');
  assert.equal(assigneeLabel({ ...sams, projectId: 'p1' }, members), 'Unavailable person');
  assert.equal(assigneeLabel({ ...agent, projectId: 'p1' }, members), 'Codex');
  assert.equal(assigneeLabel({ ...nobody, projectId: 'p1' }, members), 'Unassigned');
  assert.equal(assigneeLabel({ ...legacy, projectId: 'p1' }, members), 'Agility');
});
