import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState, type DragEvent, type MouseEvent } from 'react';
import { FileIcon } from './FileIcon';
import type { IconFor } from './file-icons';
import type { TreeNode } from './file-tree';

/** A name being typed in the tree: a new file or folder inside `parent`, or a rename of `path`. */
export type TreeEdit =
  { kind: 'file' | 'folder'; parent: string } | { kind: 'rename'; path: string; folder: boolean };

/** What the explorer does with its rows, shared by every level of the tree. */
export type TreeActions = {
  toggle: (path: string) => void;
  select: (path: string) => void;
  /** Right-click, or Shift+F10, on a row. */
  menu: (node: TreeNode, event: MouseEvent) => void;
  rename: (node: TreeNode) => void;
  remove: (node: TreeNode) => void;
  /** Drops the dragged path into a folder, '' for the root. */
  drop: (from: string, folder: string) => void;
  /** The typed name, or undefined when Esc cancelled it. */
  finishEdit: (name: string | undefined) => void;
};

// What VS Code's explorer says when you point at a file's letter.
const gitStatus: Record<string, string> = {
  M: 'Modified',
  A: 'Index Added',
  D: 'Deleted',
  R: 'Renamed',
  U: 'Untracked',
};

const dragType = 'application/x-convoy-path';

/** VS Code's inline name box: Enter or leaving it keeps the name, Esc cancels. */
function NameInput({ initial, done }: { initial: string; done: (name?: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <input
      className="code-tree-input"
      aria-label="Name"
      autoFocus
      value={value}
      // Selects the name without its extension, as VS Code does on rename.
      onFocus={(event) => {
        const dot = initial.lastIndexOf('.');
        event.target.setSelectionRange(0, dot > 0 ? dot : initial.length);
      }}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => done(value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') done(value);
        else if (event.key === 'Escape') done(undefined);
        else return;
        event.preventDefault();
      }}
    />
  );
}

/** Lets a folder row (or the tree's root) take a dragged row, highlighting while one is over it. */
export function useDropTarget(folder: string, drop: TreeActions['drop']) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        setOver(false);
        const from = event.dataTransfer.getData(dragType);
        if (!from) return;
        event.preventDefault();
        event.stopPropagation();
        drop(from, folder);
      },
    },
  };
}

function Row({
  node,
  depth,
  expanded,
  letter,
  icons,
  editing,
  actions,
}: {
  node: TreeNode;
  depth: number;
  expanded: boolean;
  letter?: string;
  icons?: IconFor;
  editing?: TreeEdit;
  actions: TreeActions;
}) {
  const target = useDropTarget(node.path, actions.drop);
  const renaming = editing?.kind === 'rename' && editing.path === node.path;
  const chevron = node.folder ? (
    expanded ? (
      <ChevronDown size={13} aria-hidden="true" />
    ) : (
      <ChevronRight size={13} aria-hidden="true" />
    )
  ) : (
    <span className="code-tree-spacer" aria-hidden="true" />
  );
  if (renaming)
    return (
      <div className="code-tree-edit" style={{ paddingLeft: 14 + depth * 14 }}>
        {chevron}
        <FileIcon icons={icons} name={node.name} folder={node.folder} open={expanded} />
        <NameInput initial={node.name} done={actions.finishEdit} />
      </div>
    );
  return (
    <button
      className={[node.ignored && 'is-ignored', target.over && 'is-drop'].filter(Boolean).join(' ')}
      style={{ paddingLeft: 14 + depth * 14 }}
      title={node.path}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(dragType, node.path);
        event.dataTransfer.effectAllowed = 'move';
      }}
      {...(node.folder ? target.props : {})}
      onClick={() => (node.folder ? actions.toggle(node.path) : actions.select(node.path))}
      onContextMenu={(event) => actions.menu(node, event)}
      onKeyDown={(event) => {
        if (event.key === 'F2') actions.rename(node);
        else if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey))
          actions.remove(node);
        else return;
        event.preventDefault();
      }}
    >
      {chevron}
      <FileIcon icons={icons} name={node.name} folder={node.folder} open={expanded} />
      <span className={letter ? `code-tree-name is-git-${letter}` : 'code-tree-name'}>
        {node.name}
      </span>
      {letter && (
        <span
          className={`code-letter is-${letter}`}
          title={node.folder ? 'Contains changes' : gitStatus[letter]}
        >
          {node.folder ? '•' : letter}
        </span>
      )}
    </button>
  );
}

/** VS Code's explorer: folders open and close in place, and a file opens in the editor. */
export function FileTree({
  nodes,
  parent = '',
  open,
  selected,
  depth = 0,
  letters,
  icons,
  editing,
  actions,
}: {
  nodes: TreeNode[];
  /** The folder these rows are in, '' for the root. */
  parent?: string;
  open: Set<string>;
  selected?: string;
  depth?: number;
  /** Source control letters of changed files, by path. */
  letters: Map<string, string>;
  /** The file icon theme's icons, when one is on. */
  icons?: IconFor;
  editing?: TreeEdit;
  actions: TreeActions;
}) {
  const adding = editing && editing.kind !== 'rename' && editing.parent === parent;
  return (
    <ul role={depth ? 'group' : 'tree'} aria-label={depth ? undefined : 'Files'}>
      {adding && (
        <li className="code-tree-edit" style={{ paddingLeft: 14 + depth * 14 }}>
          {editing.kind === 'folder' ? (
            <ChevronRight size={13} aria-hidden="true" />
          ) : (
            <span className="code-tree-spacer" aria-hidden="true" />
          )}
          <FileIcon icons={icons} name="" folder={editing.kind === 'folder'} />
          <NameInput initial="" done={actions.finishEdit} />
        </li>
      )}
      {nodes.map((node) => {
        const expanded = node.folder && open.has(node.path);
        return (
          <li
            key={node.path}
            role="treeitem"
            aria-expanded={node.folder ? expanded : undefined}
            aria-selected={!node.folder && node.path === selected}
          >
            <Row
              node={node}
              depth={depth}
              expanded={expanded}
              letter={letters.get(node.path)}
              icons={icons}
              editing={editing}
              actions={actions}
            />
            {expanded && node.children && (
              <FileTree
                nodes={node.children}
                parent={node.path}
                open={open}
                selected={selected}
                depth={depth + 1}
                letters={letters}
                icons={icons}
                editing={editing}
                actions={actions}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
