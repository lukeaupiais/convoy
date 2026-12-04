/** What Find in Files looks for, with VS Code's three toggles. */
export type SearchQuery = {
  text: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The pattern sent to the runner, and whether it is a regular expression. */
export function searchPattern(query: SearchQuery) {
  if (!query.wholeWord) return { pattern: query.text, regex: query.regex };
  const body = query.regex ? query.text : escape(query.text);
  return { pattern: `\\b(?:${body})\\b`, regex: true };
}

/** The same search in the browser, to mark matches in a line and to replace them; undefined when invalid. */
export function searchRegExp(query: SearchQuery) {
  const { pattern, regex } = searchPattern(query);
  try {
    return new RegExp(regex ? pattern : escape(pattern), query.matchCase ? 'g' : 'gi');
  } catch {
    return undefined;
  }
}

/** Each match's start and end in a line. */
export function matchesIn(line: string, matcher: RegExp) {
  const found: [number, number][] = [];
  for (const match of line.matchAll(new RegExp(matcher.source, matcher.flags))) {
    if (!match[0]) break;
    found.push([match.index, match.index + match[0].length]);
  }
  return found;
}

/** Replaces every match, with $1-style groups when the search is a regular expression. */
export function replaceAll(text: string, query: SearchQuery, replacement: string) {
  const matcher = searchRegExp(query);
  if (!matcher) return text;
  return query.regex
    ? text.replace(matcher, replacement)
    : text.replace(matcher, () => replacement);
}
