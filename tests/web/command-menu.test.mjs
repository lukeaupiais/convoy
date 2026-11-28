import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/app/command-menu.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { commandItems } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
);

const data = {
  tickets: [
    { id: 2, title: 'Fix the login redirect', status: 'In progress', projectId: 'p1' },
    { id: 12, title: 'Login redirect loses the return path', status: 'Backlog', projectId: 'p1' },
    { id: 7, title: 'Write the release notes', status: 'Done', projectId: 'p2' },
  ],
  projects: [
    { id: 'p1', name: 'Workspace' },
    { id: 'p2', name: 'Docs' },
  ],
  currentProjectId: 'p1',
  inboxCount: 3,
  runsNeedingYou: { p1: 2 },
};
const ids = (query) => commandItems(data, query).map((item) => item.id);

test('with nothing typed it offers current project tickets, views, Inbox, My work and New ticket', () => {
  assert.deepEqual(ids(''), [
    'ticket:12',
    'ticket:2',
    'page:p1:board',
    'page:p1:list',
    'page:p1:runs',
    'page:Inbox',
    'page:My work',
    'new-ticket',
  ]);
  const runs = commandItems(data, '').find((item) => item.id === 'page:p1:runs');
  assert.equal(runs.meta, '2 need you');
  assert.equal(runs.label, 'Workspace › Runs');
});

test('a CVY id or number finds that ticket in any project', () => {
  assert.deepEqual(ids('cvy-7'), ['ticket:7']);
  assert.deepEqual(ids('7'), ['ticket:7']);
  assert.equal(commandItems(data, 'CVY-7')[0].meta, 'Done · Docs');
});

test('text matches ticket titles and page names', () => {
  assert.deepEqual(ids('login'), ['ticket:12', 'ticket:2']);
  assert.deepEqual(ids('docs'), ['page:p2:board', 'page:p2:list', 'page:p2:runs']);
  assert.deepEqual(ids('inbox'), ['page:Inbox']);
  assert.deepEqual(ids('new'), ['new-ticket']);
  assert.deepEqual(ids('nothing like this'), []);
});

test('pages for every project are reachable, current project first', () => {
  assert.deepEqual(ids('runs'), ['page:p1:runs', 'page:p2:runs']);
  assert.deepEqual(commandItems(data, 'runs')[1].target, {
    kind: 'page',
    page: 'Project board',
    projectId: 'p2',
    view: 'runs',
  });
});
