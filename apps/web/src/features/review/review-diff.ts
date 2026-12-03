/** One line of a diff hunk. Line numbers are left out on the side the line isn't on. */
export type DiffLine = {
  kind: 'context' | 'add' | 'delete';
  oldLine?: number;
  newLine?: number;
  text: string;
};

export type DiffHunk = { header: string; lines: DiffLine[] };

export type ReviewFile = {
  path: string;
  /** A new file too large for the runner to diff: listed, but its contents aren't in the diff. */
  untracked: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
};

const hunkHeader = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

/** The changed files of a workspace review: the diff's files, then new files only `git status` lists. */
export function reviewFiles(review: { status: string; diff: string } | undefined): ReviewFile[] {
  if (!review) return [];
  const files: ReviewFile[] = [];
  let file: ReviewFile | undefined;
  let hunk: DiffHunk | undefined;
  let oldLine = 0;
  let newLine = 0;
  for (const line of review.diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      // The b/ path names the file after the change, which is what a reviewer looks for.
      const path = line.match(/ b\/(.+)$/)?.[1] ?? line.slice('diff --git '.length);
      file = { path, untracked: false, additions: 0, deletions: 0, hunks: [] };
      files.push(file);
      hunk = undefined;
      continue;
    }
    if (!file) continue;
    const header = line.match(hunkHeader);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      const renamed = line.match(/^\+\+\+ b\/(.+)$/);
      if (renamed) file.path = renamed[1];
      continue;
    }
    if (line.startsWith('+')) {
      hunk.lines.push({ kind: 'add', newLine: newLine++, text: line.slice(1) });
      file.additions += 1;
    } else if (line.startsWith('-')) {
      hunk.lines.push({ kind: 'delete', oldLine: oldLine++, text: line.slice(1) });
      file.deletions += 1;
    } else if (line.startsWith(' ')) {
      hunk.lines.push({
        kind: 'context',
        oldLine: oldLine++,
        newLine: newLine++,
        text: line.slice(1),
      });
    }
    // "\ No newline at end of file" and blank trailing lines carry nothing to show.
  }
  for (const entry of review.status.split('\n')) {
    if (!entry.startsWith('?? ')) continue;
    const path = entry.slice(3).trim();
    if (path && !files.some((value) => value.path === path))
      files.push({ path, untracked: true, additions: 0, deletions: 0, hunks: [] });
  }
  return files;
}
