import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const js = ts.transpileModule(
  await readFile(
    new URL('../../apps/web/src/features/workflows/reviewer-choices.ts', import.meta.url),
    'utf8',
  ),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const { reviewerChoices } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
);

const members = [
  { projectId: 'p1', userId: 'u1', displayName: 'Ada' },
  { projectId: 'p1', userId: 'u2', displayName: 'Grace' },
  { projectId: 'p2', userId: 'u3', displayName: 'Linus' },
  { projectId: 'p1', userId: 'u1', displayName: 'Ada' },
];

test('reviewers are the project’s people, by name, once each', () => {
  assert.deepEqual(reviewerChoices(members, 'p1', []), [
    { userId: 'u1', displayName: 'Ada' },
    { userId: 'u2', displayName: 'Grace' },
  ]);
});

test('someone chosen who has left the project stays listed without their id', () => {
  assert.deepEqual(reviewerChoices(members, 'p1', ['u2', 'u9']), [
    { userId: 'u1', displayName: 'Ada' },
    { userId: 'u2', displayName: 'Grace' },
    { userId: 'u9', displayName: 'Unavailable person' },
  ]);
});

test('without a project there is no one to choose', () => {
  assert.deepEqual(reviewerChoices(members, undefined, []), []);
});
