/**
 * VS Code's quick-open matching: every character of the query appears in order. Matches at
 * word starts and in a row score higher; the result marks which characters matched.
 */
export function fuzzyMatch(query: string, text: string) {
  const wanted = query.replace(/\s+/g, '').toLowerCase();
  if (!wanted) return { score: 0, positions: [] as number[] };
  const lower = text.toLowerCase();
  const positions: number[] = [];
  let score = 0;
  let from = 0;
  for (const char of wanted) {
    const at = lower.indexOf(char, from);
    if (at < 0) return undefined;
    const previous = text[at - 1];
    if (at === 0 || /[\s/._\-:]/.test(previous ?? '')) score += 8;
    else if (previous && previous === previous.toLowerCase() && text[at] !== lower[at]) score += 6;
    if (positions.at(-1) === at - 1) score += 5;
    score -= Math.min(at - from, 10) * 0.1;
    positions.push(at);
    from = at + 1;
  }
  return { score: score - text.length * 0.01, positions };
}

/** Files ranked for Quick Open: a match in the file name counts more than one in its folders. */
export function rankFiles(query: string, paths: string[], limit = 50) {
  const ranked: { path: string; score: number; positions: number[] }[] = [];
  for (const path of paths) {
    const slash = path.lastIndexOf('/') + 1;
    const inName = fuzzyMatch(query, path.slice(slash));
    const inPath = fuzzyMatch(query, path);
    if (inName)
      ranked.push({
        path,
        score: inName.score + 20,
        positions: inName.positions.map((at) => at + slash),
      });
    else if (inPath) ranked.push({ path, ...inPath });
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}
