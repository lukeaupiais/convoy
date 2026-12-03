import type { Session } from '../api/runtime';

/**
 * Whether a run has changes to review yet. A chat without a workflow can be reviewed any time;
 * a workflow run only once it has finished or reached its last review step, as a pull request is
 * reviewed once its work is pushed, not while its first job is failing.
 */
export function reviewReached(session: Pick<Session, 'flow' | 'workflow'>) {
  const flow = session.flow;
  if (!flow) return true;
  if (flow.status === 'completed') return true;
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  const lastReview = nodes.filter((node) => node.kind === 'human').at(-1);
  if (!lastReview) return false;
  return (
    flow.nodeId === lastReview.id ||
    (flow.history ?? []).some((entry) => entry.nodeId === lastReview.id)
  );
}
