import { requiredText } from '../../shared/validation.mjs';

export const codeFileCommands = [
  'listFiles',
  'readFile',
  'writeFile',
  'changeFiles',
  'commitCode',
  'pushCode',
  'openPreview',
  'openService',
  'listWorktrees',
  'findFiles',
  'searchFiles',
];

// The editor opens whole files, so a read pages through the runner's line-limited reads.
const MAX_FILE_CHARS = 2_000_000;
const MAX_PAGES = 200;
const MAX_SAVE_CHARS = 200_000;

/** A folder's entries from a runner too old to list one, which answers with file paths under it. */
function childEntries(folder, paths) {
  const prefix = folder === '.' ? '' : `${folder}/`;
  const entries = new Map();
  for (const file of paths.filter((path) => path.startsWith(prefix))) {
    const [name, ...rest] = file.slice(prefix.length).split('/');
    entries.set(name, { name, folder: rest.length > 0, ignored: false });
  }
  return [...entries.values()].sort(
    (a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name),
  );
}

/**
 * Reads that also work, read-only, on an agent's worktree when Code opens its branch. From
 * the person's own code workspace they also open any of the repository's other worktrees.
 */
export const codeReadCommands = ['listFiles', 'readFile', 'findFiles', 'searchFiles'];

/** A glob for file names holding these letters in order, in any case: utl matches util.ts. */
export function nameGlob(query) {
  const name = requiredText(query, 'File name', 200).split('/').at(-1);
  const letters = [...name.replace(/\s+/g, '')].filter((char) => !'[]\\!{}'.includes(char)).slice(0, 40);
  if (letters.length === 0) throw new Error('Type part of a file name.');
  const each = letters.map((char) =>
    char.toLowerCase() === char.toUpperCase() ? `[${char}]` : `[${char.toLowerCase()}${char.toUpperCase()}]`,
  );
  return `*${each.join('*')}*`;
}

/**
 * Reads and writes the files of a person's code workspace through the session's own
 * execution grant, so every path and stale-write guard of the runner still applies.
 * Only a code workspace can be written, committed, pushed or previewed; an agent's worktree can only be read.
 */
export function createCodeFiles({ tool, asPerson, openPreview, openService }) {
  function codeSession(session, input) {
    if (session.kind !== 'code' && !codeReadCommands.includes(input.action))
      throw new Error('Only your own code workspace can be changed.');
    // The repository's other worktrees open through the person's own code workspace, on its runner.
    if (session.kind !== 'code' && input.worktree !== undefined)
      throw new Error('Open other worktrees from your own code workspace.');
    if (!session.workspace) throw new Error('This workspace isn’t ready yet. Open Code again.');
    if (session.assignment?.state === 'uncertain')
      throw new Error('Confirm what happened on the original runner before using this workspace.');
  }
  const path = (value) => requiredText(value, 'File path', 1000);
  const worktreeOf = (input) =>
    input.worktree === undefined ? undefined : requiredText(input.worktree, 'Worktree', 4096);

  async function read(session, file, worktree) {
    const readPage = (args) =>
      worktree === undefined
        ? tool(session, 'read_file', args)
        : asPerson(session, { action: 'worktree', operation: 'read', worktree, path: args.path, offset: args.offset, column: args.column });
    let text = '';
    let hash;
    let offset = 1;
    let column = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await readPage({ path: file, offset, column, limit: 2000 });
      if (hash && result.sha256 !== hash)
        throw new Error('The file changed while it was being read. Open it again.');
      hash = result.sha256;
      text += result.text;
      if (text.length > MAX_FILE_CHARS) throw new Error('This file is too large to open.');
      if (!result.truncated) return { text, hash };
      // A page cut mid-line continues that line; otherwise the next page starts a new line.
      if (result.nextColumn === null) text += '\n';
      offset = result.nextOffset;
      column = result.nextColumn ?? 0;
    }
    throw new Error('This file is too large to open.');
  }

  return {
    handles: (action) => codeFileCommands.includes(action),
    async command(session, input) {
      codeSession(session, input);
      const worktree = worktreeOf(input);
      if (input.action === 'listWorktrees')
        return { worktrees: (await asPerson(session, { action: 'worktree', operation: 'list' })).worktrees };
      if (input.action === 'listFiles') {
        // One folder at a time, as VS Code's explorer loads a folder when it opens.
        const folder = input.path === undefined || input.path === '' ? '.' : path(input.path);
        const result =
          worktree === undefined
            ? await tool(session, 'list_files', { path: folder, entries: true })
            : await asPerson(session, { action: 'worktree', operation: 'files', worktree, path: folder });
        return {
          entries: result.entries ?? childEntries(folder, result.paths),
          truncated: result.truncated,
        };
      }
      if (input.action === 'readFile') return read(session, path(input.path), worktree);
      // Quick Open: files whose names hold the query's letters in order, found by the runner's ripgrep.
      if (input.action === 'findFiles') {
        if (worktree !== undefined) throw new Error('Quick Open searches the branch you have open.');
        const result = await tool(session, 'list_files', { path: '.', glob: nameGlob(input.query), limit: 1000 });
        return { paths: result.paths, truncated: result.truncated };
      }
      if (input.action === 'changeFiles') {
        if (!['mkdir', 'move', 'delete'].includes(input.operation))
          throw new Error('Choose a new folder, a move or a delete.');
        const to = input.operation === 'move' ? path(input.to) : undefined;
        return asPerson(session, { action: 'explorer', operation: input.operation, path: path(input.path), to });
}

      // Find in Files: the runner's ripgrep search, which skips .git, .env files and Convoy's own folders.
      if (input.action === 'searchFiles') {
        if (worktree !== undefined) throw new Error('Search the worktree you have open.');
        const result = await tool(session, 'search_files', {
          query: requiredText(input.query, 'Search', 500),
          regex: input.regex === true,
          caseSensitive: input.caseSensitive === true,
          ...(input.glob === undefined ? {} : { glob: requiredText(input.glob, 'Files to include', 300) }),
          limit: 500,
        });
        return {
          hits: result.hits.map(({ path: file, line, text }) => ({ path: file, line, text })),
          truncated: result.truncated,
        };
      }
      if (input.action === 'commitCode') return asPerson(session, { action: 'commit', message: input.message });
      if (input.action === 'pushCode') return asPerson(session, { action: 'push' });
      if (input.action === 'openPreview') {
        if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
          throw new Error('Choose a port from 1 to 65535.');
        const page = input.path === undefined ? '/' : requiredText(input.path, 'Preview path', 2000);
        if (!page.startsWith('/')) throw new Error('A preview path starts with /.');
        return openPreview(session, input.port, page);
      }
      if (input.action === 'openService') {
        const service = requiredText(input.service, 'Service', 40);
        if (!/^[a-z][a-z0-9-]{0,39}$/u.test(service)) throw new Error('Invalid service name.');
        const page = input.path === undefined ? '/' : requiredText(input.path, 'Service path', 2000);
        if (!page.startsWith('/')) throw new Error('A service path starts with /.');
        return openService(session, service, page);
      }
      if (typeof input.content !== 'string' || typeof input.baseHash !== 'string')
        throw new Error('Saving needs the file’s content and the hash it was read with.');
      if (input.content.length > MAX_SAVE_CHARS)
        throw new Error('Code can save files up to 200,000 characters.');
      const result = await tool(session, 'write_file', {
        path: path(input.path),
        content: input.content,
        expectedHash: input.baseHash,
      });
      return { hash: result.sha256 };
    },
  };
}
