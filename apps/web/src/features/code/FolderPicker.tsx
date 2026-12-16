import { Check, ChevronDown, Folder, GitBranch } from 'lucide-react';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';
import type { RecentFolder } from './OpenCode';
import type { AgentBranch, Viewed } from './BranchMenu';

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/**
 * The folder Code has open, beside the project switcher: your folders, the worktrees
 * agents work in (view only), and Open code.
 */
export function FolderPicker({
  current,
  computer,
  folders,
  open,
  openOther,
  agents,
  viewing,
  view,
  refresh,
}: {
  current: { runnerId: string; path: string };
  computer: (runnerId: string) => string;
  folders: RecentFolder[];
  open: (runnerId: string) => void;
  openOther: () => void;
  agents: AgentBranch[];
  viewing?: Viewed;
  view: (agent?: Viewed) => void;
  /** Refreshes the list of agents' worktrees as the menu opens. */
  refresh: () => void;
}) {
  const ref = useDetailsPopover();
  const choose = (run: () => void) => {
    if (ref.current) ref.current.open = false;
    run();
  };
  const agent = agents.find((value) => value.sessionId === viewing?.sessionId);
  const yours = (runnerId: string) => runnerId === current.runnerId && !viewing?.sessionId;
  return (
    <>
      <span className="folder-picker-divider" aria-hidden="true">
        /
      </span>
      <details
        ref={ref}
        className="folder-picker"
        onToggle={(event) => event.currentTarget.open && refresh()}
      >
        <summary>
          {viewing?.sessionId
            ? `${agent?.title ?? viewing.branch} · view only`
            : `${folderName(current.path)} on ${computer(current.runnerId)}`}
          <ChevronDown size={14} />
        </summary>
        <div className="folder-picker-menu">
          <div className="folder-picker-group">You</div>
          {folders.map((folder) => (
            <button
              key={folder.runnerId}
              type="button"
              aria-current={yours(folder.runnerId) ? 'true' : undefined}
              onClick={() =>
                choose(() =>
                  folder.runnerId === current.runnerId ? view(undefined) : open(folder.runnerId),
                )
              }
            >
              <Folder size={15} />
              {folderName(folder.path)}
              <small>
                {folder.path} · {computer(folder.runnerId)}
              </small>
              {yours(folder.runnerId) && <Check size={14} />}
            </button>
          ))}
          {agents.length > 0 && <div className="folder-picker-group">Agents</div>}
          {agents.map((value) => (
            <button
              key={value.sessionId}
              type="button"
              aria-current={value.sessionId === viewing?.sessionId ? 'true' : undefined}
              onClick={() =>
                choose(() =>
                  view({ key: value.sessionId, branch: value.branch, sessionId: value.sessionId }),
                )
              }
            >
              <GitBranch size={15} />
              {value.title}
              <small>view only</small>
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
