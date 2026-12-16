import type { Session } from '../../shared/api/runtime';
import { toolName } from '../../shared/lib/tool-names';
import { countLabel } from '../../shared/lib/number';
export type ActivityEvent = Session['events'][number];
export type ToolActivity = {
  key: string;
  seq: number;
  callId?: string;
  agentSessionId?: string;
  tool: string;
  args: Record<string, unknown>;
  approvalId?: string;
  status:
    'queued' | 'running' | 'approval' | 'approved' | 'succeeded' | 'failed' | 'denied' | 'stopped';
  output?: unknown;
  before?: string;
};
export type TimelineItem =
  | { kind: 'event'; event: ActivityEvent }
  | { kind: 'tools'; key: string; tools: ToolActivity[] }
  | { kind: 'widget'; key: string; callId: string; event: ActivityEvent };
export function buildTimeline(events: ActivityEvent[], session: Session): TimelineItem[] {
  const items: TimelineItem[] = [];
  const calls = new Map<string, ToolActivity>();
  const approvals = new Map<string, ToolActivity>();
  const reads = new Map<string, { text: string; hash: string }>();
  const key = (e: ActivityEvent, id?: string) => `${e.agentSessionId ?? 'main'}:${id}`;
  function add(e: ActivityEvent, tool: string, id?: string, args: Record<string, unknown> = {}) {
    const activity: ToolActivity = {
      key: `tool-${e.seq}`,
      seq: e.seq,
      callId: id,
      agentSessionId: e.agentSessionId,
      tool,
      args,
      status: 'queued',
    };
    const last = items.at(-1);
    if (last?.kind === 'tools') last.tools.push(activity);
    else items.push({ kind: 'tools', key: `tools-${e.seq}`, tools: [activity] });
    calls.set(key(e, id ?? activity.key), activity);
    return activity;
  }
  function find(e: ActivityEvent, id?: string) {
    const found = id ? calls.get(key(e, id)) : undefined;
    if (found) return found;
    const legacy = [...calls.values()]
      .reverse()
      .find(
        (t) =>
          (!id || !t.callId) &&
          t.tool === (e.tool ?? e.approval?.tool) &&
          t.agentSessionId === e.agentSessionId &&
          t.output === undefined,
      );
    if (legacy && id) {
      legacy.callId = id;
      calls.set(key(e, id), legacy);
    }
    return legacy;
  }
  for (const e of events) {
    // A started helper shows as its own row; only a failed start shows as a tool.
    if (e.tool === 'start_helper' && !(e.type === 'tool_result' && e.isError)) continue;
    if (e.type === 'tool_requested') {
      const t = add(e, e.tool ?? 'tool', e.callId, e.args);
      const read = reads.get(`${e.agentSessionId}:${t.args.path}`);
      if (
        ['write_file', 'apply_patch'].includes(t.tool) &&
        read &&
        read.hash === t.args.expectedHash
      )
        t.before = read.text;
    } else if (e.type === 'approval_requested' && e.approval) {
      const a = e.approval;
      const t = find(e, a.callId) ?? add(e, a.tool, a.callId, a.args);
      t.args = a.args;
      t.approvalId = a.id;
      t.status = 'approval';
      approvals.set(a.id, t);
    } else if (e.type === 'approval_decision') {
      const t = approvals.get(e.approvalId ?? '');
      if (t) t.status = e.allow ? 'approved' : 'denied';
    } else if (e.type === 'tool_started') {
      const t = find(e, e.callId) ?? add(e, e.tool ?? 'tool', e.callId, e.args);
      t.status = 'running';
    } else if (e.type === 'tool_result') {
      const t = find(e, e.callId) ?? add(e, e.tool ?? 'tool', e.callId);
      t.output = e.output;
      if (t.status !== 'denied') t.status = e.isError ? 'failed' : 'succeeded';
      const output = e.output as { text?: string; sha256?: string } | undefined;
      if (t.tool === 'read_file' && typeof output?.text === 'string' && output.sha256)
        reads.set(`${e.agentSessionId}:${t.args.path}`, { text: output.text, hash: output.sha256 });
      // A plugin tool with a page shows it in the transcript, after the steps that made it.
      if (e.extension?.widget && e.callId && !e.isError)
        items.push({ kind: 'widget', key: `widget-${e.seq}`, callId: e.callId, event: e });
    } else if (
      [
        'user',
        'assistant',
        'assistant_interrupted',
        'ticket_linked',
        'delegation_result',
        'access_changed',
        'artifact_saved',
        'memory_used',
        'memory_changed',
        'memory_suggested',
        'helper_started',
        'failed',
        'interrupted',
        'placement_error',
        'resume_blocked',
        'workflow_error',
      ].includes(e.type)
    )
      items.push({ kind: 'event', event: e });
  }
  // Recovery also covers historical/truncated event windows without a matching request.
  if (session.pending && !approvals.has(session.pending.id)) {
    const p = session.pending;
    const e = {
      seq: -1,
      at: '',
      type: 'approval_requested',
      agentSessionId: session.currentAgentSessionId,
    };
    const t = add(e, p.tool, p.callId, p.args as Record<string, unknown>);
    t.approvalId = p.id;
    t.status = 'approval';
  }
  for (const t of calls.values())
    if (
      ['approval', 'approved', 'running', 'queued'].includes(t.status) &&
      t.approvalId !== session.pending?.id &&
      !session.control?.busy &&
      !['running', 'queued', 'waiting_question', 'waiting_approval'].includes(session.status) &&
      !session.commands?.some(
        (c) =>
          c.callId === t.callId &&
          c.agentSessionId === t.agentSessionId &&
          ['running', 'stopping'].includes(c.state),
      )
    )
      t.status = 'stopped';
  return items;
}
export function toolLabel(t: ToolActivity) {
  const rawDetail =
    t.args.path ??
    t.args.command ??
    t.args.title ??
    t.args.name ??
    t.args.query ??
    t.args.pattern ??
    t.args.url;
  const detail =
    t.tool === 'apply_patch' && typeof rawDetail === 'string' && Array.isArray(t.args.edits)
      ? `${rawDetail} · ${countLabel(t.args.edits.length, 'edit')}`
      : ['search_files', 'web_search'].includes(t.tool) && typeof rawDetail === 'string'
        ? `“${rawDetail}”`
        : rawDetail;
  return {
    name: toolName(t.tool),
    detail: typeof detail === 'string' ? detail : undefined,
  };
}
const failedStatuses = ['failed', 'denied', 'stopped'];
const files = (n: number) => (n === 1 ? 'a file' : `${n} files`);
/** What a set of steps did, in plain words: "Searched the code, read 2 files, ran a command". */
export function stepSummary(tools: Pick<ToolActivity, 'tool' | 'args'>[]) {
  const count = new Map<string, number>();
  const kind = (tool: string) =>
    ['search_files', 'list_files', 'inspect_repository'].includes(tool)
      ? 'code'
      : ['write_file', 'apply_patch'].includes(tool)
        ? 'edit'
        : tool === 'shell' || tool === 'start_command'
          ? 'run'
          : tool;
  for (const t of tools) count.set(kind(t.tool), (count.get(kind(t.tool)) ?? 0) + 1);
  const shell = tools.filter((t) => t.tool === 'shell' || t.tool === 'start_command');
  const parts = [...count].map(([k, n]) => {
    if (k === 'code') return 'searched the code';
    if (k === 'read_file') return `read ${files(n)}`;
    if (k === 'edit') {
      const paths = new Set(tools.filter((t) => kind(t.tool) === 'edit').map((t) => t.args.path));
      return `edited ${files(paths.size || n)}`;
    }
    if (k === 'run')
      return n === 1 &&
        typeof shell[0]?.args.command === 'string' &&
        shell[0].args.command.length <= 24
        ? `ran ${shell[0].args.command}`
        : n === 1
          ? 'ran a command'
          : `ran ${n} commands`;
    if (k === 'web_search') return 'searched the web';
    if (k === 'read_page') return n === 1 ? 'read a web page' : `read ${n} web pages`;
    const name = toolName(k).toLowerCase();
    return n === 1 ? name : `${name} (${n})`;
  });
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
/** The group's summary line, with the failed part kept apart so it can be shown in red. */
export function toolGroupLabel(tools: ToolActivity[]) {
  const active = [...tools]
    .reverse()
    .find((tool) => ['queued', 'running', 'approval', 'approved'].includes(tool.status));
  if (active) {
    const label = toolLabel(active);
    return {
      text:
        active.status === 'approval'
          ? `Needs you · ${label.name}`
          : `${label.name}${label.detail ? ` · ${label.detail}` : ''}`,
      failed: '',
    };
  }
  const failed = tools.filter((tool) => failedStatuses.includes(tool.status)).length;
  return { text: stepSummary(tools), failed: failed ? `${failed} failed` : '' };
}
