const unquote = (path: string) => (path.startsWith('"') ? (JSON.parse(path) as string) : path);

/** The file's section of a `git diff HEAD`, found by its new (or, when deleted, old) path. */
function section(diff: string, path: string) {
  const parts = diff.split(/^(?=diff --git )/m);
  return parts.find((part) => {
    const lines = part.split('\n');
    const header = (prefix: string) =>
      lines
        .find((line) => line.startsWith(prefix))
        ?.slice(prefix.length)
        .trim();
    const [after, before] = [header('+++ '), header('--- ')].map((value) =>
      value === undefined || value === '/dev/null' ? undefined : unquote(value).slice(2),
    );
    return (after ?? before) === path;
  });
}

/**
 * What a changed file held at HEAD, rebuilt by undoing its part of `git diff HEAD` on the
 * text it has now. Undefined when the diff doesn't fit that text, such as after a later save.
 */
export function originalText(diff: string, path: string, current: string) {
  const part = section(diff, path);
  if (part === undefined) return undefined;
  if (/^Binary files /m.test(part)) return undefined;
  const now = current.endsWith('\n') ? current.slice(0, -1).split('\n') : current.split('\n');
  if (current === '') now.length = 0;
  const before: string[] = [];
  let at = 0;
  let started = false;
  // Without a "No newline" marker the file's last line ends as it does now.
  let endsWithNewline = current === '' || current.endsWith('\n');
  let last: string | undefined;
  for (const line of part.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      // A hunk that empties the file or adds to an empty one starts at line 0.
      const start = Math.max(0, Number(hunk[1]) - (hunk[2] === '0' ? 0 : 1));
      if (start < at) return undefined;
      before.push(...now.slice(at, start));
      at = start;
      started = true;
      continue;
    }
    if (!started) continue;
    const kind = line[0];
    const text = line.slice(1);
    if (kind === ' ') {
      if (now[at] !== text) return undefined;
      before.push(text);
      at++;
    } else if (kind === '-') before.push(text);
    else if (kind === '+') {
      if (now[at] !== text) return undefined;
      at++;
    } else if (kind === '\\') {
      if (last === ' ' || last === '-') endsWithNewline = false;
      else if (last === '+' && !current.endsWith('\n')) endsWithNewline = true;
      continue;
    } else continue;
    last = kind;
  }
  before.push(...now.slice(at));
  if (before.length === 0) return '';
  return before.join('\n') + (endsWithNewline ? '\n' : '');
}
