import type { Session } from '../api/runtime';

/**
 * The one word every screen uses for a run: the ticket, its Workflow tab, the Inbox, the Runs
 * tab, the chat list and the board card. The specific reason goes beside it in small text.
 */
export type RunWord =
  | 'Queued'
  | 'Working'
  | 'Paused'
  | 'Needs you'
  | 'Waiting for review'
  | 'Failed'
  | 'Done'
  | 'Cancelled';

/** The colour a run word is shown in. */
export type RunTone = 'queued' | 'working' | 'attention' | 'failed' | 'done' | 'muted';

const tones: Record<RunWord, RunTone> = {
  Queued: 'queued',
  Working: 'working',
  Paused: 'muted',
  'Needs you': 'attention',
  'Waiting for review': 'muted',
  Failed: 'failed',
  Done: 'done',
  Cancelled: 'muted',
};

export function runTone(word: RunWord): RunTone {
  return tones[word];
}

/** A step that ended without handing in its result failed, like a step that errored. */
const failedStates = ['failed', 'interrupted', 'awaiting_submission'];
/** States that wait on a person: a decision, an answer, an approval or a nudge to continue. */
const waitingStates = ['waiting_gate', 'waiting_approval', 'waiting_question', 'awaiting_continue'];

/** The word for a workflow run on its own, as the Runs tab and the Workflows pages list it. */
export function workflowRunWord(run: {
  status: string;
  humanTaskReviewerEligible?: boolean;
}): RunWord {
  if (run.status === 'waiting_gate' && run.humanTaskReviewerEligible === false)
    return 'Waiting for review';
  if (failedStates.includes(run.status)) return 'Failed';
  if (waitingStates.includes(run.status)) return 'Needs you';
  if (run.status === 'completed') return 'Done';
  if (run.status === 'cancelled') return 'Cancelled';
  if (run.status === 'paused') return 'Paused';
  if (['queued', 'ready', 'waiting_event'].includes(run.status)) return 'Queued';
  return 'Working';
}

type RunSession = Pick<
  Session,
  | 'status'
  | 'pending'
  | 'pendingQuestion'
  | 'assignment'
  | 'interruption'
  | 'flow'
  | 'queueReason'
  | 'queueSetup'
  | 'activeTicketId'
  | 'workspace'
  | 'terminals'
>;

/**
 * The word for a run's session. Something only a person can sort out (a lost runner, a
 * half-done step, an effect that may or may not have happened) needs you; an error is Failed.
 */
export function sessionRunWord(s: RunSession, uncertainEffect = false): RunWord {
  if (uncertainEffect || s.assignment?.state === 'uncertain' || s.interruption?.needsReview)
    return 'Needs you';
  if (s.pending || s.pendingQuestion) return 'Needs you';
  const flow = s.flow?.status;
  if (failedStates.includes(s.status) || failedStates.includes(flow ?? '')) return 'Failed';
  if (waitingStates.includes(s.status) || flow === 'waiting_gate') return 'Needs you';
  if (s.status === 'awaiting_review')
    return s.activeTicketId || s.workspace || (flow && !['completed', 'cancelled'].includes(flow))
      ? 'Needs you'
      : 'Done';
  if (s.terminals?.some((t) => t.state === 'running')) return 'Working';
  // A step that waits for a runner pauses its run; it is still queued, not paused by a person,
  // unless the runner needs setting up first.
  const queued =
    ['queued', 'ready'].includes(s.status) || (s.status === 'paused' && !!s.queueReason);
  if (queued) return s.queueSetup ? 'Needs you' : 'Queued';
  if (s.status === 'paused') return 'Paused';
  if (s.status === 'running') return 'Working';
  if (flow === 'cancelled') return 'Cancelled';
  return 'Done';
}
