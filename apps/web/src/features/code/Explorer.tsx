import { CopyMinus, FilePlus, FolderPlus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { registerCodeCommand } from './commands';
import { ExplorerMenu, type ExplorerMenuItem } from './ExplorerMenu';
import { FileTree, useDropTarget, type TreeActions, type TreeEdit } from './FileTree';
import type { IconFor } from './file-icons';
import { folderOf, parentFolders, within, type FolderEntry, type TreeNode } from './file-tree';

/** A change the explorer asks the workspace for. */
export type FileChange =
  | { operation: 'file' | 'mkdir' | 'delete'; path: string }
  | { operation: 'move'; path: string; to: string };

/**
 * VS Code's explorer: the file tree with New File, New Folder, Refresh and Collapse Folders
 * in its title, a context menu on each row, names typed in place, and drag to move.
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
  const [menu, setMenu] = useState<{ x: number; y: number; node?: TreeNode }>();
  // The row last clicked: new files go into it, or beside it when it is a file.
  const [focus, setFocus] = useState<TreeNode>();
  const closeMenu = useCallback(() => setMenu(undefined), []);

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
  async function remove(node: TreeNode) {
    if (readOnly) return;
    const ok = await confirmAction(
      `Delete ${node.name}${node.folder ? ' and everything in it' : ''}? This can’t be undone.`,
      { confirmLabel: 'Delete' },
    );
    if (ok) await apply({ operation: 'delete', path: node.path }, [folderOf(node.path)]);
  }
  async function drop(from: string, folder: string) {
    const name = from.slice(from.lastIndexOf('/') + 1);
    if (readOnly || folderOf(from) === folder || within(folder, from)) return;
    if (taken(folder, name)) return setError(`${folder || 'The root'} already has ${name}.`);
    const ok = await confirmAction(`Move ${name} into ${folder || 'the root folder'}?`, {
      confirmLabel: 'Move',
      danger: false,
    });
    const to = folder ? `${folder}/${name}` : name;
    if (ok) await apply({ operation: 'move', path: from, to }, [folderOf(from), folder]);
  }
  function refresh() {
    for (const folder of ['', ...open].filter((f) => listings.has(f)))
      void loadFolder(folder).catch((caught) => setError(errorMessage(caught)));
  }
  const copy = (path: string) => void navigator.clipboard?.writeText(path).catch(() => {});

  // The explorer's commands in the Command Palette, named as VS Code names them.
  const latest = useRef({ startNew, target, refresh, copy, active, readOnly, setOpen });
  latest.current = { startNew, target, refresh, copy, active, readOnly, setOpen };
  useEffect(() => {
    const run = latest.current;
    const file = () => {
      const path = latest.current.active;
      return path && !path.startsWith('extension:') ? path : undefined;
    };
    const commands = [
      {
        id: 'explorer.newFile',
        title: 'New File...',
        category: 'File',
        run: () => latest.current.startNew('file', latest.current.target()),
      },
      {
        id: 'explorer.newFolder',
        title: 'New Folder...',
        category: 'File',
        run: () => latest.current.startNew('folder', latest.current.target()),
      },
      {
        id: 'explorer.refresh',
        title: 'Refresh Explorer',
        category: 'File',
        run: () => latest.current.refresh(),
      },
      {
        id: 'explorer.collapse',
        title: 'Collapse Folders in Explorer',
        category: 'File',
        run: () => latest.current.setOpen(() => new Set()),
      },
      {
        id: 'explorer.copyRelativePath',
        title: 'Copy Relative Path of Active File',
        category: 'File',
        run: () => {
          const path = file();
          if (path) latest.current.copy(path);
        },
      },
    ].filter((command) => !(run.readOnly && command.id.startsWith('explorer.new')));
    const removers = commands.map(registerCodeCommand);
    return () => removers.forEach((remove) => remove());
  }, [readOnly]);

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
    menu: (node, event) => {
      event.preventDefault();
      event.stopPropagation();
      setFocus(node);
      setMenu({ x: event.clientX, y: event.clientY, node });
    },
    rename: (node) =>
      !readOnly && setEdit({ kind: 'rename', path: node.path, folder: node.folder }),
    remove: (node) => void remove(node),
    drop: (from, folder) => void drop(from, folder),
    finishEdit: (name) => void finishEdit(name),
  };
  const root = useDropTarget('', actions.drop);

  function menuItems(node?: TreeNode): ExplorerMenuItem[] {
    const parent = node ? (node.folder ? node.path : folderOf(node.path)) : '';
    const create: ExplorerMenuItem[] = readOnly
      ? []
      : [
          { label: 'New File…', run: () => startNew('file', parent) },
          { label: 'New Folder…', run: () => startNew('folder', parent) },
        ];
    if (!node) return create;
    return [
      ...(node.folder ? create : [{ label: 'Open', run: () => reveal(node.path) }]),
      { label: 'Copy Relative Path', run: () => copy(node.path), separated: true },
      ...(readOnly
        ? []
        : [
            { label: 'Rename…', keys: 'F2', run: () => actions.rename(node), separated: true },
            { label: 'Delete', keys: '⌦', run: () => void remove(node) },
          ]),
    ];
  }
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
      <div
        className={root.over ? 'code-files-tree is-drop' : 'code-files-tree'}
        {...root.props}
        onContextMenu={(event: MouseEvent) => {
          if (readOnly) return;
          event.preventDefault();
          setMenu({ x: event.clientX, y: event.clientY });
        }}
      >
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
      {menu && (
        <ExplorerMenu x={menu.x} y={menu.y} items={menuItems(menu.node)} close={closeMenu} />
      )}
    </div>
  );
}
