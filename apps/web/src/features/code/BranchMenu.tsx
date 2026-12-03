import { GitBranch } from 'lucide-react';
import { Menu } from '../../shared/ui/Menu';

export type AgentBranch = { sessionId: string; branch: string; title: string };

/** VS Code's branch picker in the status bar: your branch, then the branches agents work on. */
export function BranchMenu({
  branch,
  agentBranches,
  viewing,
  view,
  onOpen,
}: {
  branch: string;
  agentBranches: AgentBranch[];
  viewing?: AgentBranch;
  view: (branch?: AgentBranch) => void;
  /** Refreshes the list of agent branches as the menu opens. */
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
          aria-current={agent.sessionId === viewing?.sessionId}
          onClick={() => view(agent)}
        >
          <code>{agent.branch}</code>
          <span>{agent.title}</span>
        </button>
      ))}
    </Menu>
  );
}
