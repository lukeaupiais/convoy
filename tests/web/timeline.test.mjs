import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/board/timeline.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { timelineRange, draggedDates, addDays, toDay, fromDay } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('the timeline starts at the first of last month and spans whole months', () => {
  const range = timelineRange('2026-01-15', 3);
  assert.equal(fromDay(range.start), '2025-12-01');
  assert.equal(range.days, 31 + 31 + 28);
  assert.deepEqual(range.months.map((m) => [m.offset, m.days]), [[0, 31], [31, 31], [62, 28]]);
});

test('dragging moves a bar or one end by whole days, never inverting it', () => {
  const bar = { startDate: '2026-12-01', dueDate: '2026-12-14' };
  assert.deepEqual(draggedDates(bar, 'move', 3), { startDate: '2026-12-04', dueDate: '2026-12-17' });
  assert.deepEqual(draggedDates(bar, 'end', -2), { startDate: '2026-12-01', dueDate: '2026-12-12' });
  assert.deepEqual(draggedDates(bar, 'start', 20), { startDate: '2026-12-14', dueDate: '2026-12-14' });
  assert.deepEqual(draggedDates(bar, 'end', -20), { startDate: '2026-12-01', dueDate: '2026-12-01' });
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(toDay('1970-01-02'), 1);
});
