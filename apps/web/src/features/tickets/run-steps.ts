import type { Session } from '../../shared/api/runtime';

/** Where one workflow step stands in a ticket's run. */
export type RunStepState = 'done' | 'running' | 'waiting' | 'failed' | 'todo';

export type RunStep = {
  id: string;
  name: string;
  state: RunStepState;
  /** How long the step took, or has taken so far, in milliseconds. */
  duration?: number;
};

const failedStatuses = ['failed', 'interrupted', 'paused', 'cancelled'];

/**
 * A ticket run's steps in workflow order, as a CI run lists its jobs: each step done, running,
 * waiting on someone, failed or still to come, with how long it took. A step that ran more than
 * once shows its latest run.
 */
export function runSteps(session: Session, startedAt: string | undefined, now: number): RunStep[] {
  const flow = session.flow;
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  if (!flow) return [];
  const history = flow.history ?? [];
  const time = (at?: string) => (at ? Date.parse(at) : NaN);
  // When each history entry's step began: when the one before it ended, or when the run started.
  const began = history.map((_, index) => time(index ? history[index - 1].at : startedAt));
  const lastEnded = time(history.at(-1)?.at ?? startedAt);
  const waiting = !!(session.pending || session.pendingQuestion || flow.status === 'waiting_gate');
  const finished = flow.status === 'completed';
  return nodes.map((node) => {
    const current = !finished && node.id === flow.nodeId;
    if (current) {
      const state: RunStepState = failedStatuses.includes(flow.status)
        ? 'failed'
        : waiting
          ? 'waiting'
          : 'running';
      return {
        id: node.id,
        name: node.name,
        state,
        ...(Number.isFinite(lastEnded) ? { duration: Math.max(0, now - lastEnded) } : {}),
      };
    }
    const index = history.map((entry) => entry.nodeId).lastIndexOf(node.id);
    if (index < 0) return { id: node.id, name: node.name, state: 'todo' };
    const duration = time(history[index].at) - began[index];
    return {
      id: node.id,
      name: node.name,
      state: history[index].outcome === 'failed' ? 'failed' : 'done',
      ...(Number.isFinite(duration) ? { duration: Math.max(0, duration) } : {}),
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
