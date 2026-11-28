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
const { matchesAssignee } = await import(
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
