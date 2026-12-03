import { ChevronDown, ChevronRight } from 'lucide-react';
import { FileIcon } from './FileIcon';
import type { IconFor } from './file-icons';
import type { TreeNode } from './file-tree';

/** VS Code's explorer: folders open and close in place, and a file opens in the editor. */
export function FileTree({
  nodes,
  open,
  toggle,
  selected,
  select,
  depth = 0,
  letters,
  icons,
}: {
  nodes: TreeNode[];
  open: Set<string>;
  toggle: (path: string) => void;
  selected?: string;
  select: (path: string) => void;
  depth?: number;
  /** Source control letters of changed files, by path. */
  letters: Map<string, string>;
  /** The file icon theme's icons, when one is on. */
  icons?: IconFor;
}) {
  return (
    <ul role={depth ? 'group' : 'tree'} aria-label={depth ? undefined : 'Files'}>
      {nodes.map((node) => {
        const folder = node.folder;
        const expanded = folder && open.has(node.path);
        return (
          <li
            key={node.path}
            role="treeitem"
            aria-expanded={folder ? expanded : undefined}
            aria-selected={!folder && node.path === selected}
          >
            <button
              className={node.ignored ? 'is-ignored' : undefined}
              style={{ paddingLeft: 14 + depth * 14 }}
              title={node.path}
              onClick={() => (folder ? toggle(node.path) : select(node.path))}
            >
              {folder ? (
                expanded ? (
                  <ChevronDown size={13} aria-hidden="true" />
                ) : (
                  <ChevronRight size={13} aria-hidden="true" />
                )
              ) : (
                <span className="code-tree-spacer" aria-hidden="true" />
              )}
              <FileIcon icons={icons} name={node.name} folder={folder} open={expanded} />
              {node.name}
              {!folder && letters.has(node.path) && (
                <span className={`code-letter is-${letters.get(node.path)}`}>
                  {letters.get(node.path)}
                </span>
              )}
            </button>
            {expanded && node.children && (
              <FileTree
                nodes={node.children}
                open={open}
                toggle={toggle}
                selected={selected}
                select={select}
                depth={depth + 1}
                letters={letters}
                icons={icons}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
