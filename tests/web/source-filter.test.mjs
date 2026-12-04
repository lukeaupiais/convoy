import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = ts.transpileModule(await readFile(new URL('../../apps/web/src/features/board/source-filter.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { matchesSource, needsMapping, sourceFilters } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const clickup = { connectionId: 'cu', remoteId: 't1' };
const tickets = [
  { id: 1, projectId: 'p', status: 'Ready' },
  { id: 2, projectId: 'p', status: 'QA', externalLinks: [clickup] },
  { id: 3, projectId: 'p', status: 'Ready', externalLinks: [{ connectionId: 'cu', remoteId: 'list:9', container: true }] },
];
const state = {
  tickets,
  ticketImportBindings: [{ projectId: 'p', connectionId: 'lin' }],
  ticketConnections: [{ id: 'cu', name: 'ClickUp · Checkout' }, { id: 'lin', name: 'Linear · Core' }, { id: 'gh', name: 'Elsewhere' }],
};

test('the Source filter lists Convoy and each board feeding the project, and only when there is one', () => {
  assert.deepEqual(sourceFilters(state, 'p').map((value) => value.value), ['all', 'convoy', 'cu', 'lin']);
  assert.deepEqual(sourceFilters({ tickets: [], ticketConnections: [] }, 'p'), []);
});

test('Convoy tickets include the ones standing for a remote list; a source shows its own', () => {
  assert.deepEqual(tickets.filter((t) => matchesSource(t, 'convoy')).map((t) => t.id), [1, 3]);
  assert.deepEqual(tickets.filter((t) => matchesSource(t, 'cu')).map((t) => t.id), [2, 3]);
  assert.equal(tickets.every((t) => matchesSource(t, 'all')), true);
});

test('only a source ticket whose status has no column needs mapping', () => {
  const board = { columns: [{ id: 'a', name: 'Ready', value: 'Ready' }, { id: 'b', name: 'Done', value: 'Done' }] };
  assert.deepEqual(tickets.filter((t) => needsMapping(board, t)).map((t) => t.id), [2]);
});
