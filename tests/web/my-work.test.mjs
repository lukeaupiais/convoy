import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/my-work.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { myWork } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const projects = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Beta' },
];
const ticket = (id, projectId, extra) => ({ id, projectId, status: 'In progress', ...extra });

test('my open assigned and review tickets, grouped by project', () => {
  const tickets = [
    ticket(1, 'a', { assignee: { kind: 'user', id: 'luke' } }),
    ticket(2, 'a', { assignee: { kind: 'user', id: 'luke' }, status: 'Done' }),
    ticket(3, 'b', { assignee: { kind: 'agent', name: 'Codex' }, reviewerId: 'luke' }),
    ticket(4, 'b', { assignee: { kind: 'user', id: 'sam' } }),
  ];
  assert.deepEqual(
    myWork(tickets, projects, 'luke').map(({ project, rows }) => [
      project.name,
      rows.map(({ ticket, role }) => [ticket.id, role]),
    ]),
    [
      ['Alpha', [[1, 'Assigned']]],
      ['Beta', [[3, 'Review']]],
    ],
  );
  assert.deepEqual(myWork(tickets, projects, undefined), []);
});
