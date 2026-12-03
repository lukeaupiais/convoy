import { GitBranch } from 'lucide-react';
import { Menu } from '../../shared/ui/Menu';

export type AgentBranch = { sessionId: string; branch: string; title: string };
/** One of the repository's other worktrees: the main checkout, or a `git worktree add` folder. */
export type Worktree = { path: string; branch: string };
/**
 * What Code shows instead of your own branch, read-only: an agent's branch (its `sessionId`)
 * or another worktree of the repository (its `worktree` path).
 */
export type Viewed = { key: string; branch: string; sessionId?: string; worktree?: string };

// The last two folders say which worktree it is; the whole path is in the tooltip.
const shortPath = (path: string) => {
  const parts = path.split('/').filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path;
};

/** VS Code's branch picker in the status bar: your branch, the branches agents work on, then the repository's worktrees. */
export function BranchMenu({
  branch,
  agentBranches,
  worktrees,
  viewing,
  view,
  onOpen,
}: {
  branch: string;
  agentBranches: AgentBranch[];
  worktrees: Worktree[];
  viewing?: Viewed;
  view: (branch?: Viewed) => void;
  /** Refreshes the lists of agent branches and worktrees as the menu opens. */
  onOpen: () => void;
}) {
  return (
    <Menu
      label="Switch branch"
      align="start"
      className="code-branch-menu"
      onOpenChange={(open) => open && onOpen()}
      trigger={
        <>
          <GitBranch size={12} aria-hidden="true" />
          {viewing ? `${viewing.branch} · read only` : branch}
        </>
      }
    >
      <div className="code-branch-group">Your branch</div>
      <button aria-current={!viewing} onClick={() => view(undefined)}>
        <code>{branch}</code>
      </button>
      {agentBranches.length > 0 && <div className="code-branch-group">Agent branches</div>}
      {agentBranches.map((agent) => (
        <button
          key={agent.sessionId}
          aria-current={agent.sessionId === viewing?.key}
          onClick={() =>
            view({ key: agent.sessionId, branch: agent.branch, sessionId: agent.sessionId })
          }
        >
          <code>{agent.branch}</code>
          <span>{agent.title}</span>
        </button>
      ))}
      {worktrees.length > 0 && <div className="code-branch-group">Worktrees</div>}
      {worktrees.map((worktree) => (
        <button
          key={worktree.path}
          title={worktree.path}
          aria-current={worktree.path === viewing?.key}
          onClick={() =>
            view({ key: worktree.path, branch: worktree.branch, worktree: worktree.path })
          }
        >
          <code>{worktree.branch}</code>
          <span>{shortPath(worktree.path)}</span>
        </button>
      ))}
    </Menu>
  );
}
