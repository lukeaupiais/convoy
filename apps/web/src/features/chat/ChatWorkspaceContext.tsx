import { useState } from 'react';
import { Folder, GitBranch, Terminal, ChevronDown } from 'lucide-react';
import { command, type RuntimeState, type Session } from '../../shared/api/runtime';
import { copyText } from '../../shared/lib/browser';
import './chat-workspace-context.css';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';
import { errorMessage } from '../../shared/lib/error';
import { useTransient } from '../../shared/ui/useTransient';

export function ChatWorkspaceContext({
  session,
  state,
}: {
  session: Session;
  state: RuntimeState;
}) {
  const popover = useDetailsPopover();
  const [copied, setCopied] = useTransient<string>();
  const [terminalError, setTerminalError] = useState('');
  const [terminalBusy, setTerminalBusy] = useState(false);
  const project = state.projects.find((p) => p.id === session.projectId);
  const policy = session.placement?.mode === 'inherit' ? project?.placement : session.placement;
  const runner = state.runners.find(
    (r) => r.id === (session.runnerId ?? session.assignment?.runnerId ?? policy?.runnerId),
  );
  const environment = state.environments.find((e) => e.id === runner?.environmentId);
  const preparing = session.assignment?.state === 'reserved';
  const uncertain = session.assignment?.state === 'uncertain';
  const status = uncertain
    ? 'Workspace needs a check'
    : preparing
      ? 'Preparing workspace…'
      : session.status === 'queued'
        ? 'Queued · waiting for capacity'
        : session.workspace
          ? session.workspace.branch
          : session.status === 'failed'
            ? 'Run failed · see details'
            : policy && policy.mode !== 'none'
              ? 'Workspace on first message'
              : 'Text replies only';
  const attach = `npm run attach -- ${session.id}`;
  const terminal = `npm run terminal -- ${session.id}`;
  const liveTerminal = session.terminals?.find((item) => item.state === 'running');
  return (
    <details ref={popover} className="chat-workspace-context">
      <summary>
        <Folder size={13} />
        <span>{project?.name ?? 'No project'}</span>
        {environment && <span>{environment.kind === 'local' ? 'Local' : environment.name}</span>}
        <span className="workspace-status">
          {session.workspace && <GitBranch size={12} />} {status}
        </span>
        <ChevronDown size={12} />
      </summary>
      <div className="workspace-context-body">
        {runner && (
          <p>
            {environment?.name} · {runner.name}
            <code>{runner.repository}</code>
          </p>
        )}
        {policy?.mode === 'pool' && !runner && (
          <p>
            Pool ·{' '}
            {state.runnerPools.find((p) => p.id === policy.poolId)?.name ?? 'Unavailable pool'}
          </p>
        )}
        {session.workspace && <code>{session.workspace.path}</code>}
        {(uncertain || session.status === 'queued') && (
          <p role="status">
            {uncertain ? session.assignment?.message : session.queueReason}{' '}
            {uncertain
              ? 'Check that computer, then use Confirm the earlier work stopped in Chat settings.'
              : 'Queued work retries automatically. Check repository health in Environments, or stop the queued message.'}
          </p>
        )}
        {session.status === 'failed' && !session.workspace && !uncertain && (
          <p>The chat couldn’t start its work. Check the error below, then choose Resume.</p>
        )}
        <div className="workspace-terminal">
          <Terminal size={14} />
          <span>Chat from a terminal</span>
          <code>{attach}</code>
          <button
            type="button"
            onClick={async () => {
              try {
                await copyText(attach);
                setCopied('Copied');
              } catch {
                setCopied('Select the command to copy');
              }
            }}
          >
            Copy
          </button>
        </div>
        {session.workspace && runner?.capabilities.terminal && (
          <div className="workspace-terminal">
            <Terminal size={14} />
            <span>{liveTerminal ? 'Reconnect terminal' : 'Open in a terminal'}</span>
            <code>{terminal}</code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await copyText(terminal);
                  setCopied('Copied');
                } catch {
                  setCopied('Select the command to copy');
                }
              }}
            >
              Copy
            </button>
            {liveTerminal && (
              <button
                type="button"
                disabled={terminalBusy}
                onClick={async () => {
                  setTerminalBusy(true);
                  setTerminalError('');
                  try {
                    await command('claim', { sessionId: session.id, label: 'Web chat' });
                    await command('stopTerminal', {
                      sessionId: session.id,
                      terminalId: liveTerminal.terminalId,
                    });
                  } catch (error) {
                    setTerminalError(errorMessage(error, 'Could not stop terminal.'));
                  } finally {
                    setTerminalBusy(false);
                  }
                }}
              >
                {terminalBusy ? 'Stopping…' : 'Stop'}
              </button>
            )}
          </div>
        )}
        {session.workspace && runner && !runner.capabilities.terminal && (
          <small>This environment doesn’t support opening a terminal.</small>
        )}
        <span role="status">{copied}</span>
        {terminalError && <small role="alert">{terminalError}</small>}
      </div>
    </details>
  );
}
