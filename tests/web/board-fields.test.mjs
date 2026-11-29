import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/board/board-fields.ts', import.meta.url),
  'utf8',
);
// The source-ownership rule lives in integrations; stub it so each test can set what the source allows.
globalThis.__writable = null;
const stub =
  'data:text/javascript;base64,' +
  Buffer.from('export const writableTicketStatuses = () => globalThis.__writable;').toString(
    'base64',
  );
const js = ts
  .transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  .outputText.replace(/from ['"]\.\.\/integrations['"]/, `from '${stub}'`);
const { valueFor, columnFor, sourceOwnsBoardField } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const ticket = {
  id: 3,
  projectId: 'p',
  title: 'Fix login',
  priority: 'High',
  status: 'Ready',
  customFields: { team: 'Web' },
};
const projects = [{ id: 'p', name: 'Payments' }];

test('card fields read from the ticket', () => {
  assert.equal(valueFor(ticket, 'project', projects), 'Payments');
  assert.equal(valueFor(ticket, 'priority', projects), 'High');
  assert.equal(valueFor(ticket, 'custom.team', projects), 'Web');
  assert.equal(valueFor(ticket, 'custom.missing', projects), '');
  assert.equal(valueFor(ticket, 'unknown', projects), '');
  assert.equal(valueFor({ ...ticket, projectId: 'gone' }, 'project', projects), 'Project');
});

const board = {
  columns: [
    { id: 'ready', name: 'Ready' },
    { id: 'done', name: 'Done' },
  ],
  tickets: [{ ticketId: 3, columnId: 'done' }],
};

test('a ticket sits in its placed column, or the first one', () => {
  assert.equal(columnFor(board, ticket), 'done');
  assert.equal(columnFor(board, { ...ticket, id: 9 }), 'ready');
  assert.equal(columnFor({ columns: [] }, ticket), '');
});

test('the source owns the field only when no column is a status it allows', () => {
  const state = { ticketConnections: [] };
  globalThis.__writable = null;
  assert.equal(sourceOwnsBoardField(board, ticket, state), false);
  globalThis.__writable = ['Done'];
  assert.equal(sourceOwnsBoardField(board, ticket, state), false);
  globalThis.__writable = ['Closed'];
  assert.equal(sourceOwnsBoardField(board, ticket, state), true);
});
