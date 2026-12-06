import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/production/releases.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { releasesFrom, changelog } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
);

const deploy = (id, sha, environment, createdAt, extra = {}) => ({
  id,
  source: 'GitHub',
  environment,
  state: 'ready',
  sha,
  ref: 'main',
  message: `Deploy ${sha}`,
  author: 'maya',
  url: '',
  environmentUrl: '',
  createdAt,
  current: false,
  ...extra,
});
const pull = (id, ticketId, number, updatedAt, login = 'pi', state = 'merged') => ({
  id,
  ticketId,
  number,
  updatedAt,
  state,
  author: { login },
  url: `https://github.com/acme/app/pull/${number}`,
});
const tickets = [
  { id: 1, title: 'Apple Pay button' },
  { id: 2, title: 'Postcode lookup' },
  { id: 3, title: 'Retry declined payments' },
];

test('deploys of one commit become one release with its route in order', () => {
  const [release] = releasesFrom([
    deploy('b', 'abc1234def', 'Production', '2026-12-05T18:20:00Z', { ref: 'v2.14.0' }),
    deploy('a', 'abc1234def', 'Staging', '2026-12-05T16:40:00Z', { state: 'inactive' }),
  ]);
  assert.equal(release.name, 'v2.14.0');
  assert.deepEqual(
    release.route.map((d) => d.environment),
    ['Staging', 'Production'],
  );
  assert.equal(release.departedAt, '2026-12-05T16:40:00Z');
  assert.equal(release.shipped, true);
});

test('each release carries the pull requests merged since the one before it', () => {
  const releases = releasesFrom(
    [
      deploy('old', 'aaa0000', 'Production', '2026-12-04T10:00:00Z'),
      deploy('new', 'bbb1111', 'Production', '2026-12-05T10:00:00Z', { ticketId: 3 }),
    ],
    [
      pull('p1', 1, 10, '2026-12-04T09:00:00Z'),
      pull('p2', 2, 11, '2026-12-04T12:00:00Z', 'maya'),
      pull('p3', 2, 12, '2026-12-05T09:00:00Z'),
      pull('p4', 1, 13, '2026-12-05T09:30:00Z', 'pi', 'open'),
      pull('p5', 1, 14, '2026-12-05T11:00:00Z'),
    ],
    tickets,
  );
  const [newest, oldest] = releases;
  assert.equal(newest.name, 'bbb1111');
  assert.deepEqual(
    newest.cargo.map((c) => [c.ticket.id, c.pulls.map((p) => p.number)]),
    [
      [2, [11, 12]],
      [3, []],
    ],
  );
  assert.deepEqual(newest.crew, ['maya', 'pi']);
  assert.deepEqual(
    oldest.cargo.map((c) => c.ticket.id),
    [1],
  );
  assert.equal(
    changelog(newest),
    '## bbb1111\n\n- Postcode lookup (CVY-2, #11, #12)\n- Retry declined payments (CVY-3)',
  );
});
