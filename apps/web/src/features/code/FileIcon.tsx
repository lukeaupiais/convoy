import type { IconFor } from './file-icons';

/** A file or folder's icon from the file icon theme; nothing when no theme is on. */
export function FileIcon({
  icons,
  name,
  folder,
  open,
}: {
  icons?: IconFor;
  name: string;
  folder?: boolean;
  open?: boolean;
}) {
  const src = icons?.(name, folder, open);
  return src ? <img className="code-file-icon" src={src} alt="" aria-hidden="true" /> : null;
}
