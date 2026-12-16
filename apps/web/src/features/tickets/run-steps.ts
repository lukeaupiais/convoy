import type { Session } from '../../shared/api/runtime';

/** Where one workflow step stands in a ticket's run. */
export type RunStepState = 'done' | 'running' | 'waiting' | 'failed' | 'todo';

export type RunStep = {
  id: string;
  name: string;
  state: RunStepState;
  /** How long the step took, or has taken so far, in milliseconds. */
  duration?: number;
  /** When the step began and ended (epoch ms); a step still going has no end. */
  from?: number;
  to?: number;
};

const failedStatuses = ['failed', 'interrupted', 'paused', 'cancelled'];

/**
 * A ticket run's steps in workflow order, as a CI run lists its jobs: each step done, running,
 * waiting on someone, failed or still to come, with how long it took. A step that ran more than
 * once shows its latest run.
 */
export function runSteps(
  session: Session,
  startedAt: string | undefined,
  now: number,
  /** The run stopped partway and needs recovery, which marks its current step failed. */
  needsRecovery = false,
): RunStep[] {
  const flow = session.flow;
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  if (!flow) return [];
  const history = flow.history ?? [];
  const time = (at?: string) => (at ? Date.parse(at) : NaN);
  // When each history entry's step began: when the one before it ended, or when the run started.
  const began = history.map((_, index) => time(index ? history[index - 1].at : startedAt));
  const lastEnded = time(history.at(-1)?.at ?? startedAt);
  const waiting = !!(
    session.pending ||
    session.pendingQuestion ||
    session.queueSetup ||
    flow.status === 'waiting_gate'
  );
  // A step paused while it waits for a runner is queued, not stopped.
  const queued = flow.status === 'paused' && !!session.queueReason;
  const finished = flow.status === 'completed';
  return nodes.map((node) => {
    const current = !finished && node.id === flow.nodeId;
    if (current) {
      const state: RunStepState =
        needsRecovery || (failedStatuses.includes(flow.status) && !queued)
          ? 'failed'
          : waiting
            ? 'waiting'
            : 'running';
      return {
        id: node.id,
        name: node.name,
        state,
        ...(Number.isFinite(lastEnded)
          ? { duration: Math.max(0, now - lastEnded), from: lastEnded }
          : {}),
      };
    }
    const index = history.map((entry) => entry.nodeId).lastIndexOf(node.id);
    if (index < 0) return { id: node.id, name: node.name, state: 'todo' };
    const duration = time(history[index].at) - began[index];
    return {
      id: node.id,
      name: node.name,
      state: history[index].outcome === 'failed' ? 'failed' : 'done',
      ...(Number.isFinite(duration)
        ? { duration: Math.max(0, duration), from: began[index], to: time(history[index].at) }
        : {}),
    };
  });
}

/** A step's duration as a CI run shows it: "45s", "3m 12s" or "1h 4m". */
export function formatDuration(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** One line of a step's log: when it happened (ms after the step began), and what. */
export type StepLogLine = {
  offset: number;
  kind: 'note' | 'prompt' | 'agent' | 'tool' | 'error' | 'output';
  /** The tool id for `tool` lines, or a short label such as "Submitted". */
  label?: string;
  text: string;
};

const failureEvents = [
  'execution_interrupted',
  'interrupted',
  'execution_preflight_failed',
  'placement_error',
  'submission_rejected',
  'terminal_lost',
  'workflow_error',
  'workflow_failed',
  'ticket_run_failed',
];

/** The file or command a tool call touches, for its log line. */
function toolTarget(args: unknown) {
  if (!args || typeof args !== 'object') return '';
  const value = args as Record<string, unknown>;
  return String(value.path ?? value.command ?? value.query ?? '');
}

/**
 * What happened during one step, as a CI job's log: the prompt the agent got, its replies, the
 * tools it ran, your approvals, the checks and their output, and anything that went wrong.
 */
export function stepLog(
  session: Pick<Session, 'events'> & { checks?: Session['checks'] },
  step: Pick<RunStep, 'from' | 'to'>,
): StepLogLine[] {
  const from = step.from;
  if (from === undefined) return [];
  const to = step.to ?? Infinity;
  const inStep = (at: string) => {
    const time = Date.parse(at);
    return time > from && time <= to;
  };
  const lines: (StepLogLine & { at: number })[] = [];
  const add = (at: string, line: StepLogLine) =>
    lines.push({ ...line, at: Date.parse(at), offset: Math.max(0, Date.parse(at) - from) });
  for (const event of session.events ?? []) {
    if (!inStep(event.at)) continue;
    const text = event.text ?? event.message ?? '';
    if (event.type === 'user' && text) add(event.at, { offset: 0, kind: 'prompt', text });
    else if (event.type === 'assistant' && text) add(event.at, { offset: 0, kind: 'agent', text });
    else if (event.type === 'tool_requested' && event.tool && event.tool !== 'submit_step')
      add(event.at, {
        offset: 0,
        kind: 'tool',
        label: event.tool,
        text: toolTarget(event.args),
      });
    else if (event.type === 'approval_requested')
      add(event.at, { offset: 0, kind: 'note', text: 'Waiting for approval' });
    else if (event.type === 'approval_decision')
      add(event.at, {
        offset: 0,
        kind: 'note',
        text: event.allow === false ? 'Denied' : 'Allowed',
      });
    else if (event.type === 'tool_result' && event.isError !== false) {
      const output = event.output as { error?: unknown } | undefined;
      if (event.isError || (output && typeof output === 'object' && output.error))
        add(event.at, {
          offset: 0,
          kind: 'error',
          label: event.tool,
          text: String(output?.error ?? 'Failed'),
        });
    } else if (event.type === 'question_requested' && event.question)
      add(event.at, { offset: 0, kind: 'note', label: 'Question', text: event.question.question });
    else if (event.type === 'step_submitted' && event.summary)
      add(event.at, { offset: 0, kind: 'note', label: 'Submitted', text: event.summary });
    else if (event.type === 'memory_used')
      add(event.at, {
        offset: 0,
        kind: 'note',
        label: 'Used memory',
        text: `${event.scopeLabel} › ${event.title}`,
      });
    else if (event.type === 'memory_changed' || event.type === 'memory_suggested')
      add(event.at, {
        offset: 0,
        kind: 'note',
        label: event.type === 'memory_suggested' ? 'Suggested for memory' : 'Remembered',
        text: `${event.summary ?? event.title} (${event.scopeLabel} › ${event.title})`,
      });
    else if (event.type === 'gate_approved')
      add(event.at, { offset: 0, kind: 'note', text: 'Approved' });
    else if (event.type === 'gate_changes_requested')
      add(event.at, {
        offset: 0,
        kind: 'note',
        label: 'Changes requested',
        text: String((event as { feedback?: string }).feedback ?? ''),
      });
    else if (failureEvents.includes(event.type) && text)
      add(event.at, { offset: 0, kind: 'error', text });
  }
  for (const check of session.checks ?? []) {
    if (!inStep(check.at)) continue;
    add(check.at, { offset: 0, kind: 'tool', label: 'run_command', text: check.command });
    const output = check.output.trimEnd().split('\n').slice(-20).join('\n');
    if (output) add(check.at, { offset: 0, kind: check.code ? 'error' : 'output', text: output });
  }
  return lines.sort((a, b) => a.at - b.at).map(({ at: _at, ...line }) => line);
}

/** A log line's time, as a CI log shows it: "0:04", "12:30" or "18h". */
export function formatLogTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
