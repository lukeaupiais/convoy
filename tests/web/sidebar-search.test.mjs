import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/search-match.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText;
const { matchTickets, matchTitles, highlight } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const tickets = [
  { id: 1, title: 'Login fails when SSO session expires' },
  { id: 4, title: 'Move login form onto the shared Dialog' },
  { id: 12, title: 'Upgrade Postgres driver' },
];

test('tickets match every word of the query, titles starting with it first', () => {
  assert.deepEqual(
    matchTickets(tickets, 'login').map((t) => t.id),
    [1, 4],
  );
  assert.deepEqual(
    matchTickets(tickets, 'form LOGIN').map((t) => t.id),
    [4],
  );
  assert.deepEqual(matchTickets(tickets, '  '), []);
});

test('a ticket number or key finds that ticket', () => {
  assert.deepEqual(
    matchTickets(tickets, 'CVY-12').map((t) => t.id),
    [12],
  );
  assert.deepEqual(
    matchTickets(tickets, '4').map((t) => t.id),
    [4],
  );
});

test('titles match by words and results are capped', () => {
  const chats = Array.from({ length: 8 }, (_, i) => ({ title: `Plan release ${i}` }));
  assert.equal(matchTitles(chats, 'release').length, 5);
  assert.deepEqual(matchTitles([{ title: 'Debug the login loop' }], 'loop login').length, 1);
});

test('highlight splits around the first match', () => {
  assert.deepEqual(highlight('Move login form', 'LOGIN'), ['Move ', 'login', ' form']);
  assert.deepEqual(highlight('Upgrade', 'login'), ['Upgrade', '', '']);
});
