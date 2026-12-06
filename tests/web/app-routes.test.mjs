import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../../apps/web/src/app/routes.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { parseAppRoute, appRouteHash } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('every page round-trips through its shareable hash', () => {
  for (const route of [
    { page: 'Inbox' },
    { page: 'My work' },
    { page: 'Project board' },
    { page: 'Chat' },
    { page: 'Chat', conversationId: 'conv/ä 1' },
    { page: 'Workflows' },
    { page: 'Workflows', runId: 'run-42' },
    { page: 'Agents' },
    { page: 'Project settings' },
    { page: 'Integrations' },
    { page: 'Providers' },
    { page: 'Environments' },
    { page: 'Chat', conversationId: 'c1', ticket: 16 },
    { page: 'Project board', ticket: 900004 },
  ])
    assert.deepEqual(parseAppRoute(appRouteHash(route)), route);
});

test('board and workflows live under their project', () => {
  for (const route of [
    { page: 'Project board', projectId: 'agent-platform' },
    { page: 'Project board', projectId: 'p/ä 1', ticket: 16 },
    { page: 'Workflows', projectId: 'agent-platform' },
    { page: 'Workflows', projectId: 'agent-platform', runId: 'run-42' },
    { page: 'Code', projectId: 'agent-platform' },
    { page: 'Production', projectId: 'agent-platform' },
    { page: 'Production', projectId: 'agent-platform', productionView: 'alerts' },
    { page: 'Production', projectId: 'agent-platform', productionView: 'deploys' },
    { page: 'Production', projectId: 'agent-platform', productionView: 'errors/4501' },
    { page: 'Production', projectId: 'agent-platform', productionView: 'deploys/abc1234' },
  ])
    assert.deepEqual(parseAppRoute(appRouteHash(route)), route);
  assert.equal(
    appRouteHash({ page: 'Project board', projectId: 'agent-platform', ticket: 16 }),
    '#/projects/agent-platform/board?ticket=16',
  );
  assert.equal(appRouteHash({ page: 'Chat', projectId: 'agent-platform' }), '#/chat');
  assert.equal(parseAppRoute('#/projects/agent-platform/chat'), null);
  assert.equal(parseAppRoute('#/projects/agent-platform/board/extra'), null);
  assert.equal(parseAppRoute('#/projects/agent-platform/production/logs'), null);
  assert.equal(
    appRouteHash({ page: 'Production', projectId: 'p1', productionView: 'errors/77' }),
    '#/projects/p1/production/errors/77',
  );
});

test('settings pages use readable slugs', () => {
  assert.equal(appRouteHash({ page: 'Environments' }), '#/settings/environments');
  assert.equal(appRouteHash({ page: 'Project settings' }), '#/settings/project');
  assert.equal(appRouteHash({ page: 'Project board', ticket: 16 }), '#/board?ticket=16');
});

test('unknown, wiki, and malformed hashes are not app routes', () => {
  assert.equal(parseAppRoute(''), null);
  assert.equal(parseAppRoute('#'), null);
  assert.equal(parseAppRoute('#wiki?project=a'), null);
  assert.equal(parseAppRoute('#/nowhere'), null);
  assert.equal(parseAppRoute('#/settings/unknown'), null);
  assert.equal(parseAppRoute('#/chat/a/b'), null);
  assert.deepEqual(parseAppRoute('#/board?ticket=-3'), { page: 'Project board' });
  assert.deepEqual(parseAppRoute('#/board?ticket=abc'), { page: 'Project board' });
  assert.deepEqual(parseAppRoute('#/chat/%E0%A4%A'), null);
});

test('a review has its own address', () => {
  assert.equal(appRouteHash({ page: 'Review', reviewId: 'chat-1' }), '#/reviews/chat-1');
  assert.deepEqual(parseAppRoute('#/reviews/chat-1'), { page: 'Review', reviewId: 'chat-1' });
  assert.equal(parseAppRoute('#/reviews/chat-1/extra'), null);
});

test('the board view stays in the address, and Board itself needs no suffix', () => {
  assert.equal(
    appRouteHash({ page: 'Project board', projectId: 'p1', boardView: 'list' }),
    '#/projects/p1/board/list',
  );
  assert.equal(
    appRouteHash({ page: 'Project board', projectId: 'p1', boardView: 'board' }),
    '#/projects/p1/board',
  );
  assert.deepEqual(parseAppRoute('#/projects/p1/board/runs?ticket=4'), {
    page: 'Project board',
    boardView: 'runs',
    projectId: 'p1',
    ticket: 4,
  });
  assert.equal(parseAppRoute('#/projects/p1/board/nowhere'), null);
});
