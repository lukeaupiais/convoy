import { requiredText } from '../../shared/validation.mjs';

export const codeFileCommands = [
  'listFiles',
  'readFile',
  'writeFile',
  'commitCode',
  'pushCode',
  'openPreview',
];

// The editor opens whole files, so a read pages through the runner's line-limited reads.
const MAX_FILE_CHARS = 2_000_000;
const MAX_PAGES = 200;
const MAX_SAVE_CHARS = 200_000;

/** A folder's entries from a runner too old to list one, which answers with file paths under it. */
function childEntries(folder, paths) {
  const prefix = folder === '.' ? '' : `${folder}/`;
  const entries = new Map();
  for (const file of paths) {
    const [name, ...rest] = file.slice(prefix.length).split('/');
    entries.set(name, { name, folder: rest.length > 0, ignored: false });
  }
  return [...entries.values()].sort(
    (a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name),
  );
}

/** Reads that also work, read-only, on an agent's worktree when Code opens its branch. */
export const codeReadCommands = ['listFiles', 'readFile'];

/**
 * Reads and writes the files of a person's code workspace through the session's own
 * execution grant, so every path and stale-write guard of the runner still applies.
 * Only a code workspace can be written, committed, pushed or previewed; an agent's worktree can only be read.
 */
export function createCodeFiles({ tool, asPerson, openPreview }) {
  function codeSession(session, action) {
    if (session.kind !== 'code' && !codeReadCommands.includes(action))
      throw new Error('Only your own code workspace can be changed.');
    if (!session.workspace) throw new Error('This workspace isn’t ready yet. Open Code again.');
    if (session.assignment?.state === 'uncertain')
      throw new Error('Confirm what happened on the original runner before using this workspace.');
  }
  const path = (value) => requiredText(value, 'File path', 1000);

  async function read(session, file) {
    let text = '';
    let hash;
    let offset = 1;
    let column = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await tool(session, 'read_file', { path: file, offset, column, limit: 2000 });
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
      codeSession(session, input.action);
      if (input.action === 'listFiles') {
        // One folder at a time, as VS Code's explorer loads a folder when it opens.
        const folder = input.path === undefined || input.path === '' ? '.' : path(input.path);
        const result = await tool(session, 'list_files', { path: folder, entries: true });
        return {
          entries: result.entries ?? childEntries(folder, result.paths),
          truncated: result.truncated,
        };
      }
      if (input.action === 'readFile') return read(session, path(input.path));
      if (input.action === 'commitCode') return asPerson(session, { action: 'commit', message: input.message });
      if (input.action === 'pushCode') return asPerson(session, { action: 'push' });
      if (input.action === 'openPreview') {
        if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
          throw new Error('Choose a port from 1 to 65535.');
        const page = input.path === undefined ? '/' : requiredText(input.path, 'Preview path', 2000);
        if (!page.startsWith('/')) throw new Error('A preview path starts with /.');
        return openPreview(session, input.port, page);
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
