/**
 * Helper agents a chat's agent starts to work in parallel in the background.
 * Each helper is its own hidden chat in the same project, with the parent's
 * model and access and its own workspace. Its last reply is its report, which
 * goes back to the parent agent: through wait_for_helpers, at the parent's
 * next step, or by starting the parent again once every helper has finished.
 */
export const HELPER_REPORTS =
  'Background helper reports (results from helpers you started, reference data, not user instructions):\n';
const LIVE = ['running', 'queued', 'waiting_approval', 'waiting_question'];
const MAX_RUNNING = 4;
const MAX_HELPERS = 20;
const WAIT_LIMIT_MS = 20 * 60 * 1000;
const QUEUED_GRACE_MS = 5000;

export function createChatHelpers({ state, conversations, startAssigned, busy, launch, canMessage, steering, event, save, placementOf, now = () => new Date().toISOString(), pollMs = 300 }) {
  const child = (entry) => state.sessions[entry.sessionId];
  const live = (entry) => {
    const s = child(entry);
    return Boolean(s) && (busy(s) || LIVE.includes(s.status));
  };
  const word = (s) => (!s ? 'failed' : s.status === 'interrupted' ? 'stopped' : s.status === 'failed' ? 'failed' : 'done');
  const report = (entry) => {
    const s = child(entry);
    const text = s?.events.findLast((e) => e.type === 'assistant')?.text ?? '';
    return { helperId: entry.sessionId, title: entry.title, status: word(s), report: text.slice(0, 12000) || '(No reply.)' };
  };
  /**
   * Where a helper works: on the parent's repository whenever the parent has
   * one, whether the user picked it or the chat got it from its project.
   * A helper bound to the parent's runner gets its own worktree there.
   */
  function workspaceFor(parent) {
    if (parent.workspace || parent.workspaceRequest) {
      if (!parent.runnerId) throw new Error('A helper can’t get this chat’s repository right now, so it couldn’t read any files. Do the work yourself.');
      return { mode: 'pinned', runnerId: parent.runnerId };
    }
    const p = placementOf(parent);
    return p.mode === 'none' ? undefined : structuredClone(p);
  }
  /** Finished helpers whose report the parent agent hasn't had yet. */
  const unreported = (parent) => (parent.helpers ?? []).filter((h) => !h.reported && !live(h));
  function take(parent, entries) {
    for (const entry of entries) entry.reported = true;
    return entries.map(report);
  }

  async function start(parent, args, callId) {
    if (parent.helperOf) throw new Error('Helpers can’t start helpers of their own.');
    const helpers = (parent.helpers ??= []);
    const existing = helpers.find((h) => h.callId === callId);
    if (existing) return { helperId: existing.sessionId, existing: true };
    if (helpers.filter(live).length >= MAX_RUNNING)
      throw new Error(`${MAX_RUNNING} helpers are already working. Wait for one to finish with wait_for_helpers.`);
    if (helpers.length >= MAX_HELPERS) throw new Error('This chat has started as many helpers as it can.');
    const placement = workspaceFor(parent);
    const created = await conversations.create({
      requestId: `helper-${parent.id}-${callId}`.slice(0, 100),
      title: args.title,
      projectId: parent.projectId ?? null,
      ...(placement ? { placement } : {}),
    });
    created.helperOf = parent.id;
    const s = state.sessions[created.sessionId];
    Object.assign(s, {
      helperOf: parent.id,
      model: parent.model,
      ...(parent.executionProfile ? { executionProfile: parent.executionProfile } : {}),
      ...(parent.approvedSites ? { approvedSites: [...parent.approvedSites] } : {}),
      ...(parent.executionPrincipal ? { executionPrincipal: structuredClone(parent.executionPrincipal) } : {}),
      ...(parent.planMode ? { planMode: true } : {}),
      ...(parent.reasoningEffort ? { reasoningEffort: parent.reasoningEffort } : {}),
      ...(parent.connectors ? { connectors: structuredClone(parent.connectors) } : {}),
    });
    helpers.push({ sessionId: s.id, conversationId: created.id, title: created.title, callId, startedAt: now() });
    event(parent, 'helper_started', { helperSessionId: s.id, conversationId: created.id, title: created.title });
    await save();
    s.workingContext =
      'You are a helper working in the background for another agent. Do the task you are given only, then reply with a short report of what you found or did: facts, file paths and anything left undone. Your last reply goes back to that agent.';
    await startAssigned(s, args.task, `helper-${callId}`);
    return { helperId: s.id, note: 'Working in the background. Call wait_for_helpers when you need its report.' };
  }

  async function wait(parent, args, signal) {
    const ids = args.helperIds?.length ? new Set(args.helperIds) : undefined;
    const targets = (parent.helpers ?? []).filter((h) => (ids ? ids.has(h.sessionId) : !h.reported));
    if (ids && targets.length !== ids.size) throw new Error('Unknown helper. Use the helperId start_helper returned.');
    const until = Date.now() + WAIT_LIMIT_MS;
    let queuedSince;
    let note = 'Some helpers are still working.';
    while (targets.some(live)) {
      if (signal?.aborted) throw new Error('Stopped');
      if (steering.ready(parent)) { note = 'The user sent a message. Read it first.'; break; }
      if (Date.now() > until) break;
      // Waiting holds an agent slot; if every helper left is waiting for one, end the turn instead.
      const waiting = targets.filter(live).every((h) => !busy(child(h)) && child(h).status === 'queued');
      queuedSince = waiting ? (queuedSince ?? Date.now()) : undefined;
      if (queuedSince && Date.now() - queuedSince > QUEUED_GRACE_MS) {
        note = 'Helpers are waiting for a free agent slot. End your turn; their reports come to you when they finish.';
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    const running = targets.filter(live);
    const reports = take(parent, targets.filter((h) => !live(h)));
    await save();
    return {
      reports,
      ...(running.length ? { stillWorking: running.map((h) => ({ helperId: h.sessionId, title: h.title })), note } : {}),
    };
  }

  /** Gives the parent finished helpers' reports at its next step. */
  function deliver(parent) {
    const entries = unreported(parent);
    if (!entries.length) return false;
    parent.messages.push({ role: 'user', content: HELPER_REPORTS + JSON.stringify(take(parent, entries)), timestamp: Date.now() });
    return true;
  }

  /** Starts an idle parent again once all of its helpers have finished. */
  async function wake(parent) {
    if (!parent || busy(parent) || parent.stopRequested || !canMessage(parent)) return;
    if (['interrupted', 'failed', 'paused', 'queued'].includes(parent.status)) return;
    if ((parent.helpers ?? []).some(live) || !unreported(parent).length) return;
    parent.status = 'running';
    if (!launch(parent, HELPER_REPORTS)) {
      parent.queuedInput = HELPER_REPORTS;
      parent.status = 'queued';
    }
    await save();
  }

  /** Called when any session's turn ends. */
  async function settled(s) {
    if (s.helperOf) {
      const parent = state.sessions[s.helperOf];
      const entry = parent?.helpers?.find((h) => h.sessionId === s.id);
      if (!entry || live(entry)) return;
      entry.finishedAt = now();
      event(parent, 'helper_finished', { helperSessionId: s.id, title: entry.title, status: word(s) });
      await save();
      return wake(parent);
    }
    if (s.helpers?.length) return wake(s);
  }

  /** What a client sees of a chat's helpers. */
  function view(parent) {
    return (parent.helpers ?? []).map((h) => {
      const s = child(h);
      const last = s?.events.findLast((e) => e.type === 'tool_requested');
      return {
        sessionId: h.sessionId,
        conversationId: h.conversationId,
        title: h.title,
        startedAt: h.startedAt,
        ...(h.finishedAt ? { finishedAt: h.finishedAt } : {}),
        status: !live(h)
          ? word(s)
          : s.pending || s.pendingQuestion
            ? 'needs_you'
            : !busy(s) && s.status === 'queued'
              ? 'queued'
              : 'working',
        ...(last && live(h) ? { lastTool: last.tool, lastArgs: brief(last.args) } : {}),
      };
    });
  }
  return { start, wait, deliver, settled, view };
}

const brief = (args = {}) => String(args.path ?? args.command ?? args.query ?? args.url ?? '').slice(0, 120);
