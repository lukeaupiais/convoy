import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/board/sprints.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { openSprints, isDoneStatus, sprintDates, daysLeft } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('the backlog lists the active sprint first, then planned ones by start date', () => {
  const sprints = [
    { id: 'late', projectId: 'p', state: 'planned', startDate: '2027-01-01' },
    { id: 'closed', projectId: 'p', state: 'closed', startDate: '2026-11-01' },
    { id: 'undated', projectId: 'p', state: 'planned', startDate: null },
    { id: 'soon', projectId: 'p', state: 'planned', startDate: '2026-12-15' },
    { id: 'now', projectId: 'p', state: 'active', startDate: '2026-12-01' },
    { id: 'other', projectId: 'q', state: 'planned', startDate: '2026-12-01' },
  ];
  assert.deepEqual(
    openSprints({ sprints }, 'p').map((s) => s.id),
    ['now', 'soon', 'late', 'undated'],
  );
});

test('done statuses match the daemon, and dates read as a short range', () => {
  assert.deepEqual(['Done', ' shipped ', 'Closed', 'In review'].map(isDoneStatus), [true, true, true, false]);
  assert.match(sprintDates({ startDate: '2026-12-01', endDate: '2026-12-14' }), /Dec 1 – Dec 14/);
  assert.equal(sprintDates({ startDate: null, endDate: null }), '');
});

test('days left counts the last day of the sprint', () => {
  const today = new Date(2026, 11, 3);
  assert.equal(daysLeft('2026-12-16', today), '14 days left');
  assert.equal(daysLeft('2026-12-03', today), '1 day left');
  assert.equal(daysLeft('2026-12-02', today), 'Ended');
});
