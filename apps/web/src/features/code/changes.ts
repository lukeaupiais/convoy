/** A changed file as VS Code's source control lists it: M, A, D, R or U (untracked). */
export type Change = { path: string; letter: string };

/** The files `git status --short` lists, with the letter VS Code shows for each. */
export function changes(status: string): Change[] {
  return status
    .split('\n')
    .filter((line) => line.length > 3)
    .map((line) => {
      const code = line.slice(0, 2);
      // A rename lists "old -> new"; the new path is the file that exists now.
      const path = line
        .slice(3)
        .split(' -> ')
        .at(-1)!
        .replace(/^"(.*)"$/, '$1');
      const letter = code === '??' ? 'U' : (code.trim()[0] ?? 'M');
      return { path, letter };
    });
}
