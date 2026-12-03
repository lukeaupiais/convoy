/** Day arithmetic for the Timeline, on YYYY-MM-DD dates in UTC. */
const dayMs = 86_400_000;
export const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / dayMs;
export const fromDay = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => fromDay(toDay(date) + days);

/** The visible window: from the first of last month, for `months` months. */
export function timelineRange(today: string, months: number) {
  const [year, month] = today.split('-').map(Number);
  const start = Date.UTC(year, month - 2, 1) / dayMs;
  const end = Date.UTC(year, month - 2 + months, 1) / dayMs;
  const labels: { name: string; offset: number; days: number }[] = [];
  for (let i = 0; i < months; i++) {
    const first = Date.UTC(year, month - 2 + i, 1) / dayMs;
    const next = Date.UTC(year, month - 1 + i, 1) / dayMs;
    labels.push({
      name: new Date(first * dayMs).toLocaleDateString(undefined, {
        month: 'long',
        timeZone: 'UTC',
      }),
      offset: first - start,
      days: next - first,
    });
  }
  return { start, days: end - start, months: labels };
}

export type BarDrag = 'move' | 'start' | 'end';

/** Where a bar's dates land after dragging it, or one of its ends, by whole days. */
export function draggedDates(
  dates: { startDate: string; dueDate: string },
  mode: BarDrag,
  days: number,
) {
  let start = toDay(dates.startDate) + (mode === 'end' ? 0 : days);
  let due = toDay(dates.dueDate) + (mode === 'start' ? 0 : days);
  if (start > due) [start, due] = mode === 'start' ? [due, due] : [start, start];
  return { startDate: fromDay(start), dueDate: fromDay(due) };
}
