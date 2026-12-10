import { useEffect } from 'react';
import { FilePen, Terminal, Wrench } from 'lucide-react';
import type { RuntimeAction, Session } from '../../shared/api/runtime';
import { ProposedChange } from '../../shared/ui/ProposedChange';
import { toolName } from '../../shared/lib/tool-names';
import type { ToolActivity } from './activity';
import './approval-dock.css';

type Decision = 'allow_once' | 'allow_always' | 'deny';

/**
 * An approval the agent waits on, docked above the composer like Claude Code: the question, what
 * would run or change, and numbered answers that 1, 2 and 3 also pick.
 */
export function ApprovalDock({
  session,
  activity,
  agent,
  working,
  act,
  onTellInstead,
}: {
  session: Session;
  activity?: ToolActivity;
  agent: string;
  working: boolean;
  act: (action: RuntimeAction, input: object) => Promise<void>;
  onTellInstead: () => void;
}) {
  const pending = session.pending;
  const disabled = working || !!session.control?.stopping;
  const args = (activity?.args ?? pending?.args ?? {}) as Record<string, unknown>;
  const options: [Decision, string][] = pending
    ? [
        ['allow_once', 'Yes'],
        ...(pending.rule
          ? ([['allow_always', `Yes, and don’t ask again for ${pending.rule.label}`]] as [
              Decision,
              string,
            ][])
          : []),
        ['deny', `No, and tell ${agent} what to do instead`],
      ]
    : [];
  function decide(decision: Decision) {
    if (!pending || disabled) return;
    void act('decide', { approvalId: pending.id, decision });
    if (decision === 'deny') onTellInstead();
  }
  const decideRef = { current: decide };
  decideRef.current = decide;
  useEffect(() => {
    if (!pending || pending.access) return;
    const key = (event: KeyboardEvent) => {
      const target = event.target as Element | null;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target?.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      const option = options[Number(event.key) - 1];
      if (!option) return;
      event.preventDefault();
      decideRef.current(option[0]);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!pending || pending.access) return null;
  const shell = pending.tool === 'shell' || pending.tool === 'start_command';
  const edit = pending.tool === 'write_file' || pending.tool === 'apply_patch';
  const question = shell
    ? `Allow ${agent} to run this command?`
    : edit
      ? `Allow ${agent} to edit ${String(args.path ?? 'this file')}?`
      : `Allow ${agent} to ${toolName(pending.tool).toLowerCase()}?`;
  return (
    <section className="approval-dock" aria-label="Approval needed">
      <h2>
        {shell ? <Terminal size={15} /> : edit ? <FilePen size={15} /> : <Wrench size={15} />}
        {question}
      </h2>
      <div className="approval-dock-detail">
        {shell && typeof args.command === 'string' ? (
          <pre>{args.command}</pre>
        ) : (
          <ProposedChange tool={pending.tool} args={args} before={activity?.before} />
        )}
      </div>
      <div className="approval-dock-options">
        {options.map(([decision, label], index) => (
          <button key={decision} type="button" disabled={disabled} onClick={() => decide(decision)}>
            <kbd>{index + 1}</kbd>
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
