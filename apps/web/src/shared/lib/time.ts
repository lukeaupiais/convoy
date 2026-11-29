/** A date and time in the same short form everywhere, such as "Nov 28, 2026, 8:20 PM". */
export function formatDateTime(at?: string | number) {
  if (at === undefined || at === '') return '';
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? String(at)
    : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
