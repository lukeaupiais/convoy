import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const read = async (path) => ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText.replace(/^import[\s\S]*?;\n/gm, '');
const source = (await read('../../apps/web/src/shared/lib/work-types.ts')) + (await read('../../apps/web/src/shared/lib/ticket-tree.ts'));
const { parentChoices, workTypeOf } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const projects = [{ id: 'p', workTypes: [
  { id: 'initiative', name: 'Initiative', icon: 'target', color: 'gold', topLevel: true },
  { id: 'task', name: 'Task', icon: 'square-check', color: 'teal' },
] }];
const tickets = [
  { id: 1, projectId: 'p', workType: 'task' },
  { id: 2, projectId: 'p', workType: 'initiative' },
  { id: 3, projectId: 'p', workType: 'task', parentId: 1 },
  { id: 4, projectId: 'q', workType: 'task' },
];

test('a project’s own top-level types sit under nothing and are offered first as parents', () => {
  const state = { projects, tickets };
  assert.deepEqual(parentChoices(state, tickets[1]), []);
  assert.deepEqual(parentChoices(state, tickets[0]).map((t) => t.id), [2]);
  assert.deepEqual(parentChoices(state, tickets[2]).map((t) => t.id), [2, 1]);
});

test('a ticket without a type is a task, and a removed type still shows by its ID', () => {
  assert.equal(workTypeOf({ projects }, { projectId: 'p' }).name, 'Task');
  assert.equal(workTypeOf({ projects }, { projectId: 'p', workType: 'gone' }).name, 'gone');
  assert.equal(workTypeOf({ projects: [] }, { projectId: 'x', workType: 'epic' }).topLevel, true);
});
