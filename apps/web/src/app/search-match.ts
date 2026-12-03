/** Matches for the sidebar search box; wiki pages come from the daemon's search. */

const limit = 5;

/** Ticket keys like "CVY-12" or "12" find that ticket; otherwise every word must appear in the title. */
export function matchTickets<T extends { id: number; title: string }>(tickets: T[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const key = /^(?:cvy-?)?(\d+)$/.exec(q);
  const words = q.split(/\s+/);
  return tickets
    .filter(
      (t) =>
        (key && t.id === Number(key[1])) ||
        words.every((word) => t.title.toLowerCase().includes(word)),
    )
    .sort((a, b) => rank(a.title, q) - rank(b.title, q) || b.id - a.id)
    .slice(0, limit);
}

export function matchTitles<T extends { title: string }>(items: T[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  return items
    .filter((item) => words.every((word) => item.title.toLowerCase().includes(word)))
    .sort((a, b) => rank(a.title, q) - rank(b.title, q))
    .slice(0, limit);
}

/** Titles that start with the query come first. */
function rank(title: string, q: string) {
  return title.toLowerCase().startsWith(q) ? 0 : 1;
}

/** Splits a title around the first match of the query, for highlighting. */
export function highlight(title: string, query: string): [string, string, string] {
  const q = query.trim().toLowerCase().split(/\s+/)[0] ?? '';
  const at = q ? title.toLowerCase().indexOf(q) : -1;
  if (at < 0) return [title, '', ''];
  return [title.slice(0, at), title.slice(at, at + q.length), title.slice(at + q.length)];
}
