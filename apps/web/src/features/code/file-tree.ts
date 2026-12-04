/** A folder's own entry, as the daemon lists one folder at a time. */
export type FolderEntry = { name: string; folder: boolean; ignored: boolean };
/** `children` is set once a folder has been loaded. */
export type TreeNode = {
  name: string;
  path: string;
  folder: boolean;
  ignored: boolean;
  children?: TreeNode[];
};

/** The tree of the folders loaded so far, keyed by folder path with the root at ''. */
export function fileTree(folders: Map<string, FolderEntry[]>, path = ''): TreeNode[] {
  return (folders.get(path) ?? []).map((entry) => {
    const child = path ? `${path}/${entry.name}` : entry.name;
    return {
      ...entry,
      path: child,
      children: entry.folder && folders.has(child) ? fileTree(folders, child) : undefined,
    };
  });
}

/** The folders that hold a file, so opening it can show where it is. */
export const parentFolders = (path: string) =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, index, parts) => parts.slice(0, index + 1).join('/'));

/**
 * The loaded folder whose listing no longer matches a changed path: the nearest loaded
 * folder above it, when that folder lacks the path's next part or a deleted path is still in it.
 */
export function staleFolder(
  folders: Map<string, FolderEntry[]>,
  path: string,
  deleted: boolean,
): string | undefined {
  const parts = path.replace(/\/$/, '').split('/');
  for (let depth = parts.length - 1; depth >= 0; depth--) {
    const folder = parts.slice(0, depth).join('/');
    const entries = folders.get(folder);
    if (!entries) continue;
    const listed = entries.some((entry) => entry.name === parts[depth]);
    // Deleting a file leaves its folder in place, so only its own folder goes stale.
    if (deleted ? listed && depth === parts.length - 1 : !listed) return folder;
    return undefined;
  }
  return undefined;
}

/** The folder a path is in, '' for the root. */
export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Where a path ends up when `from` moves to `to`: itself, or under the moved folder. */
export function movedPath(path: string, from: string, to: string) {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}

/** Whether `path` is `folder` or inside it. */
export const within = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder}/`);
