import type { RuntimeState } from '../../shared/api/runtime';
import { workflowRunWord } from '../../shared/lib/run-state';
import { liveModel, sessionReason, sessionStatus } from './sessionMonitor';

export type AttentionTarget =
  | { kind: 'conversation'; id: string }
  /** A chat whose workspace changes wait on a review, or a pull request (`pull-<link id>`). */
  | { kind: 'review'; id: string }
  | { kind: 'workflow'; id?: string }
  | { kind: 'ticket'; id: number };
export type AttentionItem = {
  id: string;
  title: string;
  status: string;
  /** Detail beyond the status; left out when the row's action already says it. */
  reason?: string;
  /** The row's button when it can't be answered in place, if not Open or Inspect. */
  action?: 'Review changes' | 'Answer';
  /** When it last changed; shown so rows from the same workflow can be told apart. */
  at?: string;
  target: AttentionTarget;
  /**
   * What the row can answer in place: a tool call to allow, a step's decision to approve, or a
   * failed step to run again.
   */
  answer?: { sessionId: string; approvalId?: string; instance?: string; retry?: true };
  /** A comment that mentions you; marking it done takes it out of the Inbox. */
  mentionId?: string;
  /** Who is asking: the ticket's agent, a person, or a workflow. */
  from: { kind: 'agent' | 'person' | 'workflow'; name: string };
  /** The ticket it is about, when there is one. */
  ticketId?: number;
};

/** The agent assigned to a session's ticket, by name; "Agent" when the ticket names none. */
function agentFor(state: RuntimeState, ticketId?: number | null) {
  const assignee = state.tickets.find((ticket) => ticket.id === ticketId)?.assignee;
  return assignee?.kind === 'agent' ? assignee.name : 'Agent';
}

/** A blocked effect failed; one that may or may not have happened needs you to check it. */
function effectWord(effect: { status: string }) {
  return effect.status === 'blocked' ? 'Failed' : 'Needs you';
}

/** What a run waits on, in a few words after its state. */
function runReason(status: string, step?: string) {
  if (status === 'awaiting_submission') return `${step ?? 'The step'} ended without its result`;
  if (status === 'awaiting_continue') return `${step ?? 'The step'} is done. Continue when ready`;
  return step;
}

/** A waiting tool call, decision step or failed step that the Inbox row can answer in place. */
function quickAnswer(session: RuntimeState['sessions'][number]): AttentionItem['answer'] {
  if (session.pending?.id) return { sessionId: session.id, approvalId: session.pending.id };
  if (session.flow?.status === 'waiting_gate' && !session.pendingQuestion && session.flow.instance)
    return { sessionId: session.id, instance: session.flow.instance };
  // Retrying is only safe once nothing may still be running the earlier attempt.
  if (
    ['failed', 'interrupted'].includes(session.flow?.status ?? '') &&
    session.flow?.instance &&
    session.assignment?.state !== 'uncertain' &&
    !session.interruption?.needsReview
  )
    return { sessionId: session.id, instance: session.flow.instance, retry: true };
  return undefined;
}

export function attentionItems(state: RuntimeState): AttentionItem[] {
  const model = liveModel(state);
  const runs = state.workflowRuns ?? [];
  const effects = (state.workflowEffects ?? []).filter((effect) =>
    ['uncertain', 'blocked'].includes(effect.status),
  );
  const orphanEffects = effects.filter(
    (effect) =>
      !model.attention.some(
        (session) =>
          session.flow?.id &&
          effect.effectKey.startsWith(`${session.flow.id}:${session.flow.instance}:`),
      ),
  );
  const items: AttentionItem[] = model.attention.map((session) => ({
    id: `session:${session.id}`,
    ...(session.status === 'awaiting_review'
      ? { action: 'Review changes' as const }
      : session.pendingQuestion
        ? { action: 'Answer' as const }
        : {}),
    title:
      state.tickets.find((ticket) => ticket.id === session.activeTicketId)?.title ?? session.title,
    status: sessionStatus(session, model.uncertainEffectFor(session)),
    reason: model.uncertainEffectFor(session)
      ? 'Check what happened before retrying.'
      : sessionReason(session),
    at: session.updatedAt,
    from: { kind: 'agent' as const, name: agentFor(state, session.activeTicketId) },
    ...(session.activeTicketId ? { ticketId: session.activeTicketId } : {}),
    ...(model.uncertainEffectFor(session) ? {} : { answer: quickAnswer(session) }),
    target:
      session.workspace && session.status === 'awaiting_review'
        ? { kind: 'review', id: session.id }
        : { kind: 'conversation', id: session.conversationId ?? session.id },
  }));
  const sessionRunIds = new Set(
    model.attention.flatMap((session) => [session.flow?.id, session.workflowRunId].filter(Boolean)),
  );
  const runIds = new Set<string>();
  for (const run of runs) {
    if (!run.independent || sessionRunIds.has(run.id)) continue;
    const uncertain = orphanEffects.find((effect) => effect.effectKey.startsWith(`${run.id}:`));
    if (
      !uncertain &&
      ![
        'waiting_gate',
        'failed',
        'interrupted',
        'awaiting_continue',
        'awaiting_submission',
      ].includes(run.status)
    )
      continue;
    if (!uncertain && run.status === 'waiting_gate' && run.humanTaskReviewerEligible === false)
      continue;
    runIds.add(run.id);
    const workflow = state.workflows.find(
      (value) => value.id === run.workflowId && value.version === run.workflowVersion,
    );
    // Runs of one workflow wait on different steps; the step's name says which one it is.
    const step = workflow?.nodes.find((node) => node.id === run.nodeId)?.name;
    items.push({
      id: `run:${run.id}`,
      title: workflow?.name ?? 'Workflow run',
      status: uncertain ? effectWord(uncertain) : workflowRunWord(run),
      reason: uncertain?.message ?? runReason(run.status, step),
      at: run.updatedAt ?? run.startedAt,
      from: { kind: 'workflow', name: workflow?.name ?? 'Workflow' },
      target: { kind: 'workflow', id: run.id },
    });
  }
  for (const failure of model.triggerFailures) {
    items.push({
      id: `trigger:${failure.triggerKey}`,
      title:
        state.tickets.find((ticket) => ticket.id === failure.ticketId)?.title ??
        `CVY-${failure.ticketId}`,
      status: 'Failed',
      reason: `The workflow couldn’t start${failure.message ? `: ${failure.message}` : '.'}`,
      from: { kind: 'workflow', name: 'Workflow' },
      ticketId: failure.ticketId,
      target: { kind: 'ticket', id: failure.ticketId },
    });
  }
  for (const effect of orphanEffects) {
    const run = runs.find((value) => effect.effectKey.startsWith(`${value.id}:`));
    if (run && runIds.has(run.id)) continue;
    const session = state.sessions.find(
      (value) =>
        value.flow?.id && effect.effectKey.startsWith(`${value.flow.id}:${value.flow.instance}:`),
    );
    items.push({
      id: `effect:${effect.effectKey}`,
      title: 'Workflow effect',
      status: effectWord(effect),
      reason: effect.message ?? `Check ${effect.operation} before retrying.`,
      from: { kind: 'workflow', name: 'Workflow' },
      target: session
        ? { kind: 'conversation', id: session.conversationId ?? session.id }
        : { kind: 'workflow', id: run?.independent ? run.id : undefined },
    });
  }
  for (const mention of state.mentions ?? []) {
    const ticket = state.tickets.find((value) => value.id === mention.ticketId);
    const author = mention.by;
    const by =
      author.kind === 'system'
        ? 'Convoy'
        : (state.projectMembers?.find((member) => member.userId === author.id)?.displayName ??
          'Someone');
    items.push({
      id: `mention:${mention.id}`,
      title: ticket?.title ?? `CVY-${mention.ticketId}`,
      status: 'Mentioned',
      reason: mention.excerpt,
      at: mention.at,
      from: { kind: 'person', name: by },
      ticketId: mention.ticketId,
      target: { kind: 'ticket', id: mention.ticketId },
      mentionId: mention.id,
    });
  }
  for (const pull of state.pullRequests ?? []) {
    const login = state.githubConnections?.find(
      (connection) => connection.id === pull.connectionId,
    )?.login;
    // Requested of the connection's account and not yet reviewed at the latest commit.
    if (
      pull.state !== 'open' ||
      !login ||
      !pull.requestedReviewers.includes(login) ||
      pull.reviews.some((review) => review.login === login && review.sha === pull.headSha)
    )
      continue;
    items.push({
      id: `pull:${pull.id}`,
      title: pull.title,
      status: 'Needs you',
      reason: `Review requested by ${pull.author.login} · pull request #${pull.number}`,
      action: 'Review changes',
      at: pull.updatedAt,
      from: { kind: 'person', name: pull.author.login },
      target: { kind: 'review', id: `pull-${pull.id}` },
    });
  }
  return items;
}
