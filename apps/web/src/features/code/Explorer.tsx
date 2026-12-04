import { CopyMinus, FilePlus, FolderPlus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../shared/lib/error';
import { FileTree, type TreeActions, type TreeEdit } from './FileTree';
import type { IconFor } from './file-icons';
import { folderOf, parentFolders, type FolderEntry, type TreeNode } from './file-tree';

/** A change the explorer asks the workspace for. */
export type FileChange =
  | { operation: 'file' | 'mkdir' | 'delete'; path: string }
  | { operation: 'move'; path: string; to: string };

/**
 * VS Code's explorer: the file tree with New File, New Folder, Refresh and Collapse Folders
 * in its title, and names typed in place.
 */
export function Explorer({
  tree,
  listings,
  open,
  setOpen,
  loadFolder,
  active,
  reveal,
  letters,
  icons,
  readOnly,
  change,
  setError,
}: {
  tree: TreeNode[];
  listings: Map<string, FolderEntry[]>;
  open: Set<string>;
  setOpen: (change: (open: Set<string>) => Set<string>) => void;
  loadFolder: (folder: string) => Promise<void>;
  /** The open file, which the tree reveals as VS Code's explorer.autoReveal does. */
  active?: string;
  reveal: (path: string) => void;
  letters: Map<string, string>;
  icons?: IconFor;
  /** An agent's branch: browse and copy only. */
  readOnly: boolean;
  /** Makes the change, then updates open tabs; the explorer reloads the folders it touched. */
  change: (change: FileChange) => Promise<void>;
  setError: (message: string) => void;
}) {
  const [edit, setEdit] = useState<TreeEdit>();
  // The row last clicked: new files go into it, or beside it when it is a file.
  const [focus, setFocus] = useState<TreeNode>();

  useEffect(() => {
    if (!active || active.startsWith('extension:')) return;
    const parents = parentFolders(active);
    setOpen((current) =>
      parents.every((folder) => current.has(folder)) ? current : new Set([...current, ...parents]),
    );
    for (const folder of parents)
      if (!listings.has(folder)) void loadFolder(folder).catch(() => {});
    requestAnimationFrame(() =>
      document
        .querySelector('.code-files [aria-selected="true"] > button')
        ?.scrollIntoView({ block: 'nearest' }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  async function apply(next: FileChange, folders: string[]) {
    try {
      await change(next);
      await Promise.all([...new Set(folders)].filter((f) => listings.has(f)).map(loadFolder));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  const taken = (folder: string, name: string) =>
    listings.get(folder)?.some((entry) => entry.name === name);
  function startNew(kind: 'file' | 'folder', parent: string) {
    if (readOnly) return;
    if (parent) {
      setOpen((current) => new Set([...current, parent]));
      if (!listings.has(parent)) void loadFolder(parent).catch(() => {});
    }
    setEdit({ kind, parent });
  }
  const target = () => (focus ? (focus.folder ? focus.path : folderOf(focus.path)) : '');
  async function finishEdit(typed: string | undefined) {
    const current = edit;
    setEdit(undefined);
    const name = typed?.trim().replace(/^\/+|\/+$/g, '');
    if (!current || !name) return;
    const folder = current.kind === 'rename' ? folderOf(current.path) : current.parent;
    const path = folder ? `${folder}/${name}` : name;
    if (current.kind === 'rename' && path === current.path) return;
    if (!name.includes('/') && taken(folder, name))
      return setError(`A file or folder ${name} already exists in this location.`);
    if (current.kind === 'rename')
      return apply({ operation: 'move', path: current.path, to: path }, [folder]);
    await apply({ operation: current.kind === 'file' ? 'file' : 'mkdir', path }, [folder]);
    if (current.kind === 'file') reveal(path);
  }
  function refresh() {
    for (const folder of ['', ...open].filter((f) => listings.has(f)))
      void loadFolder(folder).catch((caught) => setError(errorMessage(caught)));
  }

  const actions: TreeActions = {
    toggle: (path) => {
      setFocus({ name: '', path, folder: true, ignored: false });
      setOpen((current) => {
        const next = new Set(current);
        if (!next.delete(path)) next.add(path);
        return next;
      });
      if (!listings.has(path))
        void loadFolder(path).catch((caught) => setError(errorMessage(caught)));
    },
    select: (path) => {
      setFocus({ name: '', path, folder: false, ignored: false });
      reveal(path);
    },
    rename: (node) =>
      !readOnly && setEdit({ kind: 'rename', path: node.path, folder: node.folder }),
    finishEdit: (name) => void finishEdit(name),
  };

  return (
    <div className="code-files">
      <div className="code-files-head">
        <h2>Files</h2>
        {!readOnly && (
          <>
            <button
              title="New File…"
              aria-label="New File…"
              onClick={() => startNew('file', target())}
            >
              <FilePlus size={15} />
            </button>
            <button
              title="New Folder…"
              aria-label="New Folder…"
              onClick={() => startNew('folder', target())}
            >
              <FolderPlus size={15} />
            </button>
          </>
        )}
        <button title="Refresh Explorer" aria-label="Refresh Explorer" onClick={refresh}>
          <RefreshCw size={14} />
        </button>
        <button
          title="Collapse Folders in Explorer"
          aria-label="Collapse Folders in Explorer"
          onClick={() => setOpen(() => new Set())}
        >
          <CopyMinus size={15} />
        </button>
      </div>
      <div className="code-files-tree">
        <FileTree
          nodes={tree}
          open={open}
          selected={active}
          letters={letters}
          icons={icons}
          editing={edit}
          actions={actions}
        />
      </div>
    </div>
  );
}
