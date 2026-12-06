import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const compile = async (path) =>
  ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const runState = url(await compile('../../apps/web/src/shared/lib/run-state.ts'));
const shipped = url(await compile('../../apps/web/src/shared/lib/shipped.ts'));
const { shippedPull, recentlyShipped } = await import(shipped);
const cardSignal = url(
  (await compile('../../apps/web/src/features/board/card-signal.ts')).replace(
    "'../../shared/lib/run-state'",
    `'${runState}'`,
  ),
);
const sprints = url(
  "export const isDoneStatus = (s) => /^(done|complete|completed|closed|shipped)$/i.test(s.trim());\nexport const isEpic = (t) => t.workType === 'epic';",
);
const board = url(`export { cardSignal } from '${cardSignal}';\nexport * from '${sprints}';`);
const { harbourSummary } = await import(
  url(
    (await compile('../../apps/web/src/features/harbour/harbour-summary.ts'))
      .replace("'../../shared/lib/run-state'", `'${runState}'`)
      .replace("'../board'", `'${board}'`)
      .replace("'../../shared/lib/shipped'", `'${shipped}'`),
  )
);

const ticket = (id, extra = {}) => ({
  id,
  title: `T${id}`,
  projectId: 'p',
  status: 'Backlog',
  ...extra,
});

test('the harbour sorts open tickets into underway, in port, needs you and failing', () => {
  const sessions = [
    { id: 's1', status: 'running', activeTicketId: 2 },
    { id: 's2', status: 'failed', activeTicketId: 3 },
    { id: 's3', status: 'running', activeTicketId: 4, pending: { id: 'x' } },
  ];
  const summary = harbourSummary(
    [
      ticket(1),
      ticket(2, { executionSessionId: 's1' }),
      ticket(3, { executionSessionId: 's2' }),
      ticket(4, { executionSessionId: 's3' }),
      ticket(5, { status: 'Done' }),
      ticket(6, { projectId: 'other' }),
      ticket(7, { workType: 'epic' }),
    ],
    sessions,
    'p',
  );
  const ids = (list) => list.map((t) => t.id);
  assert.deepEqual(ids(summary.underway), [2]);
  assert.deepEqual(ids(summary.inPort), [1, 3, 4]);
  assert.deepEqual(ids(summary.failing), [3]);
  assert.deepEqual(ids(summary.needsYou), [4]);
});

test('an open pull request with a failed check makes its ticket failing', () => {
  const pr = (ticketId, state, checkState) => ({
    ticketId,
    state,
    checks: [{ name: 'ci', state: checkState }],
  });
  const summary = harbourSummary([ticket(1), ticket(2), ticket(3)], [], 'p', [
    pr(1, 'open', 'failed'),
    pr(2, 'merged', 'failed'),
    pr(3, 'open', 'passed'),
  ]);
  assert.deepEqual(
    summary.failing.map((t) => t.id),
    [1],
  );
});

const merged = (id, ticketId, updatedAt, state = 'merged') => ({
  id,
  ticketId,
  state,
  updatedAt,
  checks: [],
});

test('a ticket is shipped once its newest pull request merged and none is open', () => {
  assert.equal(shippedPull([merged('a', 1, '2026-12-01T00:00:00Z')], 1).id, 'a');
  assert.equal(
    shippedPull(
      [merged('a', 1, '2026-12-01T00:00:00Z'), merged('b', 1, '2026-12-02T00:00:00Z', 'open')],
      1,
    ),
    undefined,
  );
  assert.equal(
    shippedPull([merged('a', 1, '2026-12-01T00:00:00Z'), merged('b', 1, '2026-12-02T00:00:00Z')], 1)
      .id,
    'b',
  );
});

test('ships leave port for two hours after their pull request merged', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const pulls = [
    merged('a', 1, '2026-12-06T11:30:00Z'),
    merged('b', 2, '2026-12-06T09:00:00Z'),
    merged('c', 3, '2026-12-06T11:50:00Z', 'open'),
  ];
  assert.deepEqual(
    recentlyShipped(pulls, now).map((p) => p.id),
    ['a'],
  );
  const summary = harbourSummary(
    [ticket(1, { status: 'Done' }), ticket(2, { status: 'Done' })],
    [],
    'p',
    pulls,
    now,
  );
  assert.deepEqual(
    summary.shipped.map((t) => t.id),
    [1],
  );
});
