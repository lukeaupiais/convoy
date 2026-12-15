import { useEffect, useState } from 'react';
import {
  ChevronRight,
  FileSearch,
  FileText,
  GitBranch,
  LoaderCircle,
  PencilLine,
  Search,
  ShieldQuestion,
  Terminal,
  Ticket,
  X,
} from 'lucide-react';
import type { Session } from '../../shared/api/runtime';
import { command, owns, type RuntimeAction } from '../../shared/api/runtime';
import { toolGroupLabel, toolLabel, type ToolActivity } from './activity';
import { ProposedChange } from '../../shared/ui/ProposedChange';
import { lineDiff, patchPreview, readable } from '../../shared/lib/proposed-change';
import './tool-activity.css';
import { AccessRequest } from './AccessRequest';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';

export function ToolGroup({
  tools,
  session,
  working,
  act,
}: {
  tools: ToolActivity[];
  session: Session;
  working: boolean;
  act: (action: RuntimeAction, input: object) => Promise<void>;
}) {
  // Only work that is still going or waiting on you stays outside the folded summary;
  // failures fold in too, and the summary says so in red.
  const needsAttention = (t: ToolActivity) => {
    const execution = session.commands?.find(
      (c) => c.callId === t.callId && c.agentSessionId === t.agentSessionId,
    );
    return (
      (t.approvalId === session.pending?.id && !!session.pending) ||
      ['queued', 'running', 'approval', 'approved'].includes(t.status) ||
      (!!execution && ['running', 'stopping'].includes(execution.state))
    );
  };
  const completed = tools.filter((t) => !needsAttention(t));
  const [expanded, setExpanded] = useState(false);
  const summary = toolGroupLabel(
    completed.map((t) => {
      const execution = session.commands?.find(
        (c) => c.callId === t.callId && c.agentSessionId === t.agentSessionId,
      );
      const broke =
        execution?.state === 'lost' ||
        (execution?.state === 'exited' && (execution.code !== 0 || !!execution.reason));
      return broke ? { ...t, status: 'failed' as const } : t;
    }),
  );
  return (
    <section className="tool-group" aria-label="Agent activity">
      {!!completed.length && (
        <button
          type="button"
          className="tool-group-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <span>{summary.text}</span>
          {summary.failed && <span className="tool-group-failed">· {summary.failed}</span>}
          <ChevronRight size={14} className={expanded ? 'expanded' : ''} />
        </button>
      )}
      {!expanded &&
        changedFiles(completed).map((file) => (
          <button
            key={file.path}
            type="button"
            className="tool-change"
            title={file.path}
            onClick={() => setExpanded(true)}
          >
            <FileText size={15} aria-hidden="true" />
            <span>{file.path.split('/').at(-1)}</span>
            {file.added > 0 && <span className="tool-change-add">+{file.added}</span>}
            {file.removed > 0 && <span className="tool-change-remove">−{file.removed}</span>}
            <span className="tool-change-view">View changes</span>
          </button>
        ))}
      {tools
        .filter((t) => expanded || needsAttention(t))
        .map((t) => (
          <ToolCard key={t.key} activity={t} session={session} working={working} act={act} />
        ))}
    </section>
  );
}
/** Files the agent changed in these steps, with lines added and removed, like a chat's file chips. */
export function changedFiles(tools: ToolActivity[]) {
  const files = new Map<string, { path: string; added: number; removed: number }>();
  for (const t of tools) {
    if (t.status !== 'succeeded' || typeof t.args.path !== 'string') continue;
    let added = 0;
    let removed = 0;
    const after =
      t.tool === 'write_file' && typeof t.args.content === 'string'
        ? t.args.content
        : t.tool === 'apply_patch'
          ? patchPreview(t.before, t.args.edits)
          : undefined;
    if (after !== undefined && (t.before !== undefined || t.tool === 'write_file')) {
      for (const line of lineDiff(t.before ?? '', after))
        if (line.kind === 'add') added++;
        else if (line.kind === 'remove') removed++;
    } else if (t.tool === 'apply_patch' && Array.isArray(t.args.edits)) {
      const lines = (text: unknown) =>
        typeof text === 'string' && text ? text.split('\n').length : 0;
      for (const edit of t.args.edits as { oldText?: unknown; newText?: unknown }[]) {
        added += lines(edit?.newText);
        removed += lines(edit?.oldText);
      }
    } else continue;
    const file = files.get(t.args.path) ?? { path: t.args.path, added: 0, removed: 0 };
    file.added += added;
    file.removed += removed;
    files.set(t.args.path, file);
  }
  return [...files.values()];
}
function ToolIcon({ tool }: { tool: string }) {
  if (tool === 'read_file') return <FileText size={15} />;
  if (['list_files', 'search_files', 'inspect_repository'].includes(tool))
    return <Search size={15} />;
  if (['write_file', 'apply_patch'].includes(tool)) return <PencilLine size={15} />;
  if (['create_ticket', 'update_ticket', 'link_ticket'].includes(tool)) return <Ticket size={15} />;
  if (['request_execution', 'release_assignment'].includes(tool)) return <GitBranch size={15} />;
  if (tool === 'read_skill_resource' || tool === 'load_skill') return <FileSearch size={15} />;
  return <Terminal size={15} />;
}

function resultSummary(output: Record<string, unknown> | undefined) {
  if (!output) return '';
  if (typeof output.code === 'number') return output.code === 0 ? '' : `Exit ${output.code}`;
  if (typeof output.replacements === 'number') return countLabel(output.replacements, 'edit');
  if (Array.isArray(output.hits)) return countLabel(output.hits.length, 'match', 'matches');
  if (typeof output.text === 'string')
    return countLabel(output.text.replace(/\n$/, '').split('\n').length, 'line');
  if (typeof output.path === 'string') return 'Saved';
  return '';
}
function ToolCard({
  activity: t,
  session,
  working,
  act,
}: {
  activity: ToolActivity;
  session: Session;
  working: boolean;
  act: (action: RuntimeAction, input: object) => Promise<void>;
}) {
  const pending = t.approvalId === session.pending?.id ? session.pending : null;
  const [expanded, setExpanded] = useState(false);
  const label = toolLabel(t);
  const execution = t.callId
    ? session.commands?.find((c) => c.callId === t.callId && c.agentSessionId === t.agentSessionId)
    : undefined;
  const running = execution && ['running', 'stopping'].includes(execution.state);
  const effectiveStatus = running
    ? 'running'
    : execution?.state === 'lost'
      ? 'failed'
      : execution?.state === 'exited'
        ? execution.code === 0 && !execution.reason
          ? 'succeeded'
          : 'stopped'
        : t.status;
  const canControl = !session.lease || session.lease.expiresAt <= Date.now() || owns(session);
  const output = (execution ?? t.output) as Record<string, unknown> | undefined;
  const [clock, setClock] = useState(Date.now());
  const [log, setLog] = useState('');
  const [cursor, setCursor] = useState(0);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [logError, setLogError] = useState('');
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  async function readLog() {
    if (!execution) return;
    setLoading(true);
    setLogError('');
    try {
      await command('claim', { sessionId: session.id, label: 'Web chat' });
      const { result } = await command('readCommandOutput', {
        sessionId: session.id,
        commandId: execution.commandId,
        cursor,
      });
      setLog(result.text);
      setCursor(result.cursor);
      setMore(result.hasMore);
    } catch (error) {
      setLogError(errorMessage(error, 'Could not read output.'));
    } finally {
      setLoading(false);
    }
  }
  const status = pending
    ? 'Needs you'
    : {
        queued: 'Preparing',
        running: 'Running',
        approval: 'Awaiting approval',
        approved: 'Approved',
        succeeded: 'Done',
        failed: 'Failed',
        denied: 'Denied',
        stopped: 'Stopped',
      }[effectiveStatus];
  if (pending?.access)
    return (
      <AccessRequest pending={{ ...pending, access: pending.access }} working={working} act={act} />
    );
  return (
    <article className={`tool-card tool-${effectiveStatus}`}>
      <button
        type="button"
        className="tool-card-title"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {pending ? (
          <ShieldQuestion size={16} />
        ) : effectiveStatus === 'running' ? (
          <LoaderCircle size={16} className="tool-spinner" />
        ) : ['failed', 'denied', 'stopped'].includes(effectiveStatus) ? (
          <X size={15} />
        ) : (
          <ToolIcon tool={t.tool} />
        )}
        <span>
          <strong>{label.name}</strong>
          {label.detail && <small title={label.detail}>{label.detail}</small>}
        </span>
        <small className="tool-status">
          {effectiveStatus === 'succeeded' ? resultSummary(output) : status}
        </small>
      </button>
      {running && (
        <div className="command-live">
          <div>
            <small>
              {execution.lifetime === 'session' ? 'Background · ' : ''}
              {Math.max(0, Math.floor((clock - execution.startedAt) / 1000))}s
              {execution.state === 'stopping' ? ' · stopping…' : ''}
            </small>
            <button
              type="button"
              disabled={!canControl || working || execution.state === 'stopping'}
              onClick={() => void act('stopCommand', { commandId: execution.commandId })}
            >
              Stop command
            </button>
          </div>
          {execution.output && (
            <pre aria-label="Live command output">{execution.output.slice(-3000)}</pre>
          )}
        </div>
      )}
      {expanded && (
        <div className="tool-card-content">
          <ProposedChange tool={t.tool} args={t.args} before={t.before} />
          {output !== undefined && !running && (
            <div className="tool-output">
              <small>
                {effectiveStatus === 'failed' ? 'Error' : 'Result'}
                {typeof output?.code === 'number' ? ` · exit ${output.code}` : ''}
                {typeof output?.reason === 'string'
                  ? ` · ${output.reason.replaceAll('_', ' ')}`
                  : ''}
              </small>
              <pre>
                {typeof output?.error === 'string'
                  ? output.error
                  : typeof output?.output === 'string'
                    ? output.output
                    : typeof output?.text === 'string'
                      ? output.text
                      : readable(output)}
              </pre>
              {output?.truncated === true && <small>Showing the output tail.</small>}
            </div>
          )}
          {execution && (
            <div className="command-log">
              <button
                type="button"
                disabled={
                  loading ||
                  !canControl ||
                  (!more && !running && cursor >= (execution.retainedBytes ?? 0))
                }
                onClick={() => void readLog()}
              >
                {loading ? 'Loading…' : cursor ? 'Show more output' : 'Show output'}
              </button>
              {cursor > 0 && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setCursor(0);
                    setMore(true);
                    setLog('');
                  }}
                >
                  Back to start
                </button>
              )}
              {log && <pre aria-label="Retained command output">{log}</pre>}
              {logError && <p role="alert">{logError}</p>}
            </div>
          )}
          <details className="tool-raw">
            <summary>Raw details</summary>
            <pre>
              {JSON.stringify(
                { tool: t.tool, callId: t.callId, arguments: t.args, result: t.output },
                null,
                2,
              )}
            </pre>
          </details>
        </div>
      )}
    </article>
  );
}
export function InlineQuestion({
  session,
  working,
  act,
}: {
  session: Session;
  working: boolean;
  act: (action: RuntimeAction, input: object) => Promise<void>;
}) {
  const [answer, setAnswer] = useState('');
  useEffect(() => setAnswer(''), [session.pendingQuestion?.id]);
  const question = session.pendingQuestion;
  if (!question) return null;
  if (question.show === 'browser')
    return (
      <div className="inline-question">
        <p>{question.question}</p>
        <button
          type="button"
          className="primary"
          onClick={() => void act('answerQuestion', { questionId: question.id })}
        >
          {question.outcomes.at(-1)?.label ?? 'Done'}
        </button>
      </div>
    );
  return (
    <form
      className="inline-question"
      onSubmit={(e) => {
        e.preventDefault();
        void act('answerQuestion', { questionId: question.id, values: { answer } });
      }}
    >
      <p>{question.question}</p>
      <textarea
        aria-label="Answer agent question"
        value={answer}
        maxLength={12000}
        onChange={(e) => setAnswer(e.target.value)}
        rows={2}
      />
      <button className="primary" disabled={working || !answer.trim()}>
        Send answer
      </button>
    </form>
  );
}
