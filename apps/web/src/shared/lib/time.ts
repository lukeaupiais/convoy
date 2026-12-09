/** A date and time in the same short form everywhere, such as "Nov 28, 2026, 8:20 PM". */
export function formatDateTime(at?: string | number) {
  if (at === undefined || at === '') return '';
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? String(at)
    : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

/** How long ago, as an inbox shows it: "now", "5m", "3h", "2d", then the date ("Nov 28"). */
export function formatAgo(at?: string | number, now = Date.now()) {
  if (at === undefined || at === '') return '';
  const time = new Date(at).getTime();
  if (Number.isNaN(time)) return String(at);
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d`;
  return new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
