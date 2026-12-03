export type TreeNode = { name: string; path: string; children?: TreeNode[] };

/** Folders and files from a flat list of file paths, folders first, each sorted by name. */
export function fileTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] };
  for (const path of paths) {
    let parent = root;
    const parts = path.split('/');
    parts.forEach((name, index) => {
      const nodePath = parts.slice(0, index + 1).join('/');
      const file = index === parts.length - 1;
      let node = parent.children!.find((child) => child.name === name && !child.children === file);
      if (!node) {
        node = file ? { name, path: nodePath } : { name, path: nodePath, children: [] };
        parent.children!.push(node);
      }
      parent = node;
    });
  }
  const sort = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name))
      .map((node) => (node.children ? { ...node, children: sort(node.children) } : node));
  return sort(root.children!);
}

/** The folders that hold a file, so opening it can show where it is. */
export const parentFolders = (path: string) =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, index, parts) => parts.slice(0, index + 1).join('/'));
