import type { RuntimeState, Session } from '../../shared/api/runtime';
import { type RunWord, sessionRunWord } from '../../shared/lib/run-state';
import { toolName } from '../../shared/lib/tool-names';

export type SessionBucket = 'active' | 'attention' | 'paused' | 'history' | 'idle';
export function sessionBucket(s: Session): SessionBucket {
  if (
    s.pending ||
    s.pendingQuestion ||
    s.assignment?.state === 'uncertain' ||
    s.interruption?.needsReview ||
    s.queueSetup
  )
    return 'attention';
  if (s.terminals?.some((t) => t.state === 'running')) return 'active';
  if (
    [
      'waiting_approval',
      'waiting_question',
      'waiting_gate',
      'awaiting_continue',
      'awaiting_submission',
      'failed',
      'interrupted',
    ].includes(s.status)
  )
    return 'attention';
  if (s.status === 'paused') return 'paused';
  if (['running', 'queued', 'ready'].includes(s.status)) return 'active';
  // A normal chat reply is not a request for operational review.
  if (
    s.status === 'awaiting_review' &&
    (s.activeTicketId ||
      s.workspace ||
      (s.flow && !['completed', 'cancelled'].includes(s.flow.status)))
  )
    return 'attention';
  if (
    s.events.some((e) =>
      ['user', 'assistant', 'workflow_completed', 'tool_result'].includes(e.type),
    )
  )
    return 'history';
  return 'idle';
}

/** The run's state in the one word every screen uses; see shared/lib/run-state. */
export function sessionStatus(s: Session, uncertainEffect = false): RunWord {
  return sessionRunWord(s, uncertainEffect);
}

export function liveModel(state: RuntimeState) {
  const sessions = state.sessions;
  const uncertainEffects = (state.workflowEffects ?? []).filter(
    (effect) => effect.status === 'uncertain',
  );
  const effectSession = (effectKey: string) =>
    sessions.find((s) =>
      Boolean(s.flow?.id && effectKey.startsWith(`${s.flow.id}:${s.flow.instance}:`)),
    );
  const attention = sessions
    .filter(
      (s) =>
        sessionBucket(s) === 'attention' ||
        uncertainEffects.some((effect) => effectSession(effect.effectKey)?.id === s.id),
    )
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const triggerFailures = (state.automationDecisions ?? []).filter((decision) =>
    ['failed', 'blocked_active'].includes(decision.status),
  );
  return {
    attention,
    triggerFailures,
    uncertainEffectFor: (s: Session) =>
      uncertainEffects.some((effect) => effectSession(effect.effectKey)?.id === s.id),
  };
}

export function sessionReason(s: Session): string {
  if (s.control?.stopping) return 'Stopping. New messages wait until it stops.';
  if (s.interruption?.needsReview) return 'Stopped partway. Check what changed before resuming.';
  if (s.assignment?.state === 'uncertain')
    return 'Lost track of where this was running. Check that computer before continuing.';
  if (s.pending) return `Approval needed: ${toolName(s.pending.tool)}`;
  if (s.pendingQuestion) return s.pendingQuestion.question;
  // A stuck step's first sentence names the cause; the Workflow tab has the rest.
  if (s.queueReason) return s.queueSetup ? s.queueReason.split(/(?<=\.) /)[0] : s.queueReason;
  if (s.terminals?.some((t) => t.state === 'running')) return 'A terminal is running.';
  if (s.flow?.status === 'waiting_gate') return 'A workflow step needs your decision.';
  if (s.status === 'awaiting_review')
    return sessionBucket(s) === 'attention'
      ? 'Finished. Review the changes before accepting them.'
      : 'Replied.';
  if (s.status === 'failed' || s.status === 'interrupted')
    return `${stepName(s) ?? 'The run'} failed. Check the last result before continuing.`;
  if (s.status === 'paused') return 'Paused. Resume when ready.';
  if (s.status === 'awaiting_submission')
    return `${stepName(s) ?? 'The step'} ended without its result.`;
  if (s.status === 'awaiting_continue') return 'Step done. Continue when ready.';
  return (
    s.workflow?.steps[s.step]?.name ??
    (s.status === 'running' ? 'Agent is working.' : 'Finished earlier.')
  );
}

function stepName(s: Session) {
  const nodes = s.workflow?.nodes ?? s.workflow?.steps ?? [];
  return nodes.find((node) => node.id === s.flow?.nodeId)?.name;
}
