import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/ticket-status.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { ticketStatusPlacement } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const ticket = { id: 7, projectId: 'p', status: 'Backlog' };
const board = (id, grouping, columnId, projectIds = ['p']) => ({
  id,
  projectIds,
  grouping,
  columns: [
    { id: 'todo', name: 'To do' },
    { id: 'doing', name: 'In progress' },
  ],
  tickets: columnId ? [{ ticketId: 7, columnId }] : [],
});

test('the status is the column the board shows, not the ticket field', () => {
  const placement = ticketStatusPlacement(ticket, [board('a', { mode: 'local' }, 'doing')]);
  assert.equal(placement.column.name, 'In progress');
});

test('a board grouped by status wins over a local board', () => {
  const placement = ticketStatusPlacement(ticket, [
    board('a', { mode: 'local' }, 'doing'),
    board('b', { mode: 'field', field: 'status' }, 'todo'),
  ]);
  assert.equal(placement.board.id, 'b');
});

test('boards of other projects or without the ticket are ignored', () => {
  assert.equal(
    ticketStatusPlacement(ticket, [
      board('a', { mode: 'local' }, 'doing', ['q']),
      board('b', { mode: 'local' }),
    ]),
    null,
  );
});
