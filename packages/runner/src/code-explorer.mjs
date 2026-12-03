import { lstat, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, relative } from 'node:path';

const exists = async (path) => {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
};

/**
 * The explorer's own changes to a code workspace, as VS Code makes them: a new folder, a rename
 * or move of a file or folder, and a delete. `checkedPath` keeps every path inside the
 * workspace and off internal and credential paths, the same guard file tools use.
 */
export async function explorerChange(checkedPath, root, request) {
  const { operation } = request;
  if (operation === 'mkdir') {
    const path = await checkedPath(root, request.path, true);
    if (await exists(path)) throw new Error('A file or folder with that name already exists.');
    await mkdir(path, { recursive: true });
    return { path: request.path };
  }
  if (operation === 'move') {
    const from = await checkedPath(root, request.path);
    const to = await checkedPath(root, request.to, true);
    if (!relative(from, to).startsWith('..'))
      throw new Error('A folder can’t be moved into itself.');
    if (await exists(to)) throw new Error('A file or folder with that name already exists.');
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
    return { path: request.to };
  }
  if (operation === 'delete') {
    await rm(await checkedPath(root, request.path), { recursive: true });
    return { path: request.path };
  }
  throw new Error('Unsupported explorer change.');
}
