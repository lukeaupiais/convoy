import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';
import type { TreeNode } from './file-tree';

function Crumb({
  name,
  siblings,
  current,
  open,
}: {
  name: string;
  siblings: TreeNode[];
  current: string;
  open: (path: string) => void;
}) {
  const ref = useDetailsPopover();
  const pick = (node: TreeNode) => {
    if (node.children) return;
    if (ref.current) ref.current.open = false;
    open(node.path);
  };
  // A folder's entries list its files directly and its subfolders with their files beneath.
  const entries = (nodes: TreeNode[], depth: number): ReactNode[] =>
    nodes.flatMap((node) => [
      <li key={node.path}>
        <button
          style={{ paddingLeft: 10 + depth * 12 }}
          className={node.children ? 'is-folder' : undefined}
          aria-current={node.path === current ? 'true' : undefined}
          disabled={!!node.children}
          onClick={() => pick(node)}
        >
          {node.name}
        </button>
      </li>,
      ...(node.children && depth < 1 ? entries(node.children, depth + 1) : []),
    ]);
  return (
    <details className="code-crumb" ref={ref}>
      <summary>{name}</summary>
      <ul className="code-crumb-menu">{entries(siblings, 0)}</ul>
    </details>
  );
}

/**
 * VS Code's breadcrumbs: each part of the open file's path opens a list of what sits beside
 * it, so another file is a click away.
 */
export function Breadcrumbs({
  path,
  tree,
  open,
}: {
  path: string;
  tree: TreeNode[];
  open: (path: string) => void;
}) {
  const parts = path.split('/');
  let level = tree;
  return (
    <nav className="code-crumbs" aria-label="Breadcrumbs">
      {parts.map((name, index) => {
        const siblings = level;
        level = level.find((node) => node.name === name && node.children)?.children ?? [];
        return (
          <span key={index}>
            {index > 0 && <ChevronRight size={12} aria-hidden="true" />}
            <Crumb name={name} siblings={siblings} current={path} open={open} />
          </span>
        );
      })}
    </nav>
  );
}
