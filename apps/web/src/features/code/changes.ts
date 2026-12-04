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

/**
 * The letter each changed file shows in the explorer, and its folders too, as VS Code colours
 * a folder holding changes. A folder takes the first change's letter, M over the others.
 */
export function treeLetters(list: Change[]) {
  const letters = new Map<string, string>();
  for (const { path, letter } of list) {
    letters.set(path, letter);
    const parts = path.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = parts.slice(0, depth).join('/');
      const had = letters.get(folder);
      if (!had || (letter === 'M' && had !== 'M')) letters.set(folder, letter);
    }
  }
  return letters;
}
