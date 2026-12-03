/** A file icon theme's map from names to icons, in the shape of VS Code's icon theme manifest. */
export type IconManifest = {
  file: string;
  folder: string;
  folderExpanded: string;
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
};

/** The icon for a file or folder, by name, as VS Code picks one from an icon theme. */
export type IconFor = (name: string, folder?: boolean, open?: boolean) => string | undefined;

/**
 * VS Code's order: an exact file name first, then the longest extension ("test.ts" before
 * "ts"), then the theme's plain file icon. Folders match by name, open or closed.
 */
export function iconName(manifest: IconManifest, name: string, folder = false, open = false) {
  const lower = name.toLowerCase();
  if (folder)
    return open
      ? (manifest.folderNamesExpanded[lower] ?? manifest.folderExpanded)
      : (manifest.folderNames[lower] ?? manifest.folder);
  const exact = manifest.fileNames[name] ?? manifest.fileNames[lower];
  if (exact) return exact;
  const parts = lower.split('.');
  for (let start = 1; start < parts.length; start++) {
    const icon = manifest.fileExtensions[parts.slice(start).join('.')];
    if (icon) return icon;
  }
  return manifest.file;
}
