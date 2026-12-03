import type { RuntimeState } from '../../shared/api/runtime';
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
};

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
    title:
      state.tickets.find((ticket) => ticket.id === session.activeTicketId)?.title ?? session.title,
    status: sessionStatus(session, model.uncertainEffectFor(session)),
    reason: model.uncertainEffectFor(session)
      ? 'Check what happened before retrying.'
      : sessionReason(session),
    at: session.updatedAt,
    ...(model.uncertainEffectFor(session) ? {} : { answer: quickAnswer(session) }),
    target:
      session.workspace && sessionStatus(session) === 'Review needed'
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
    // Runs of one workflow wait on different steps; the step's name says which decision it is.
    const step =
      run.status === 'waiting_gate'
        ? workflow?.nodes.find((node) => node.id === run.nodeId)?.name
        : undefined;
    items.push({
      id: `run:${run.id}`,
      title: workflow?.name ?? 'Workflow run',
      status: uncertain
        ? uncertain.status === 'blocked'
          ? 'Recovery needed'
          : 'Check what happened'
        : run.status === 'waiting_gate'
          ? 'Decision needed'
          : ['failed', 'interrupted'].includes(run.status)
            ? 'Failed'
            : 'Waiting to continue',
      reason: uncertain?.message ?? step,
      at: run.updatedAt ?? run.startedAt,
      target: { kind: 'workflow', id: run.id },
    });
  }
  for (const failure of model.triggerFailures) {
    items.push({
      id: `trigger:${failure.triggerKey}`,
      title:
        state.tickets.find((ticket) => ticket.id === failure.ticketId)?.title ??
        `CVY-${failure.ticketId}`,
      status: failure.status === 'failed' ? 'Workflow start failed' : 'Workflow start blocked',
      reason: failure.message ?? 'The workflow couldn’t start.',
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
      status: effect.status === 'blocked' ? 'Recovery needed' : 'Check what happened',
      reason: effect.message ?? `Check ${effect.operation} before retrying.`,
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
      title: `${by} mentioned you on CVY-${mention.ticketId}${ticket ? ` · ${ticket.title}` : ''}`,
      status: 'Mentioned',
      reason: mention.excerpt,
      at: mention.at,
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
      status: 'Review requested',
      reason: `${pull.author.login} · pull request #${pull.number}`,
      at: pull.updatedAt,
      target: { kind: 'review', id: `pull-${pull.id}` },
    });
  }
  return items;
}
