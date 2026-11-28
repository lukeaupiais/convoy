import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/access/project-contexts.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { projectContexts } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const projects = [
  { id: 'a', name: 'A', organizationId: 'org', teamId: 't' },
  { id: 'b', name: 'B', organizationId: 'org' },
];

test('without listed contexts every project selects its own organization and team', () => {
  assert.deepEqual(
    projectContexts({ projects }).map(({ context }) => context),
    [
      { organizationId: 'org', teamId: 't', projectId: 'a' },
      { organizationId: 'org', projectId: 'b' },
    ],
  );
});

test('listed contexts keep their order and drop projects that are not loaded', () => {
  const choices = projectContexts({
    projects,
    availableContexts: [
      { organizationId: 'org', projectId: 'b' },
      { organizationId: 'org', projectId: 'gone' },
    ],
  });
  assert.deepEqual(
    choices.map(({ project }) => project.id),
    ['b'],
  );
});
