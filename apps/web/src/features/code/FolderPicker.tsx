import { Check, ChevronDown, Folder } from 'lucide-react';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';
import type { RecentFolder } from './OpenCode';

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** The folder Code has open, beside the project switcher: your other folders and Open code. */
export function FolderPicker({
  current,
  computer,
  folders,
  open,
  openOther,
}: {
  current: { runnerId: string; path: string };
  computer: (runnerId: string) => string;
  folders: RecentFolder[];
  open: (runnerId: string) => void;
  openOther: () => void;
}) {
  const ref = useDetailsPopover();
  const choose = (run: () => void) => {
    if (ref.current) ref.current.open = false;
    run();
  };
  return (
    <>
      <span className="folder-picker-divider" aria-hidden="true">
        /
      </span>
      <details ref={ref} className="folder-picker">
        <summary aria-label={`Folder: ${current.path} on ${computer(current.runnerId)}`}>
          {folderName(current.path)} on {computer(current.runnerId)} <ChevronDown size={14} />
        </summary>
        <div className="folder-picker-menu">
          {folders.map((folder) => (
            <button
              key={folder.runnerId}
              type="button"
              aria-current={folder.runnerId === current.runnerId ? 'true' : undefined}
              onClick={() => choose(() => open(folder.runnerId))}
            >
              <Folder size={15} />
              {folderName(folder.path)}
              <small>
                {folder.path} · {computer(folder.runnerId)}
              </small>
              {folder.runnerId === current.runnerId && <Check size={14} />}
            </button>
          ))}
          <hr />
          <button type="button" className="folder-picker-other" onClick={() => choose(openOther)}>
            Open code…
          </button>
        </div>
      </details>
    </>
  );
}
