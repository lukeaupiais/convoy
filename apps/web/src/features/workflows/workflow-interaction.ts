import type {
  Session,
  WorkflowActivityDescriptor,
  WorkflowEdge,
  WorkflowStep,
  WorkflowSubmission,
  WorkflowSubmissionArtifact,
} from '../../shared/api/runtime';

export type WorkflowApprovalControlState = {
  gateKey: string;
  canPrepare: boolean;
  canShow: boolean;
  controlKey?: string;
  contextKey?: string;
};

/** A first explicit claim may make control visible while preparation is in flight. */
export function approvalControlInvalidated(
  previous: WorkflowApprovalControlState,
  current: WorkflowApprovalControlState,
) {
  return (
    previous.gateKey !== current.gateKey ||
    previous.contextKey !== current.contextKey ||
    (previous.canPrepare && !current.canPrepare) ||
    (previous.canShow && !current.canShow) ||
    (previous.canShow && current.canShow && previous.controlKey !== current.controlKey)
  );
}

export function requiredGateActivityTarget(
  session: Session,
  activities: WorkflowActivityDescriptor[] = [],
) {
  const flow = session.flow;
  if (!flow || flow.status !== 'waiting_gate') return undefined;
  const edges = session.workflow?.edges ?? [];
  const edge = edges.find((value) => value.from === flow.nodeId && value.outcome === 'approved');
  const node =
    edge &&
    (session.workflow?.nodes ?? session.workflow?.steps ?? []).find(
      (value) => value.id === edge.to,
    );
  if (!node?.activity) return undefined;
  const descriptor = activities.find(
    (value) => value.ref.id === node.activity?.id && value.ref.revision === node.activity?.revision,
  );
  return descriptor?.approval.required && descriptor.approval.policy === 'workflow-gate'
    ? node.id
    : undefined;
}

export function workflowDecisionLabel(
  node: Pick<WorkflowStep, 'decisionLabels'> | undefined,
  outcome: 'approved' | 'changes_requested',
) {
  return (
    node?.decisionLabels?.[outcome] ?? (outcome === 'approved' ? 'Approve' : 'Request changes')
  );
}

export function workflowDecisionCapabilities(
  nodeId: string,
  edges: WorkflowEdge[],
  material: { required?: boolean; available?: boolean } = {},
) {
  const outgoing = edges.filter((edge) => edge.from === nodeId);
  const supports = (outcome: string) =>
    outgoing.some((edge) => edge.outcome === outcome) ||
    outgoing.some((edge) => edge.outcome === '*') ||
    outgoing.some((edge) => edge.outcome === 'default');
  return {
    approve:
      (outgoing.length === 0 || supports('approved')) &&
      !(material.required && !material.available),
    requestChanges: supports('changes_requested'),
  };
}

const statusLabels: Record<string, string> = {
  waiting_gate: 'Decision required',
  waiting_event: 'Waiting for event',
  awaiting_continue: 'Ready to continue',
  awaiting_submission: 'Output required',
};

export function workflowStatusLabel(status: string) {
  return (
    statusLabels[status] ??
    status.replaceAll('_', ' ').replace(/^./, (value) => value.toUpperCase())
  );
}

/** Keep configured labels authoritative; make undeclared field keys readable. */
export function workflowFieldLabel(field: string, label?: string) {
  return (
    label ||
    field
      .replace(
        /([a-z0-9])([A-Z])/g,
        (_, before: string, after: string) => `${before} ${after.toLowerCase()}`,
      )
      .replace(/[_-]+/g, ' ')
      .replace(/^./, (value) => value.toUpperCase())
  );
}

/** Required input and recovery state take precedence over execution progress. */
export function workflowAttentionLabel(session: Session) {
  if (session.pendingQuestion) return 'Answer required';
  if (session.pending) return 'Permission required';
  if (workflowNeedsRecovery(session)) return 'Recovery required';
  if (session.flow?.status === 'waiting_gate') return 'Decision required';
  return undefined;
}

/** Only known textual captures are eligible for inline preview. */
export function workflowArtifactPreviewKind(
  artifact?: Pick<WorkflowSubmissionArtifact, 'mime' | 'name' | 'path'>,
) {
  const mime = (artifact?.mime ?? '').split(';')[0].trim().toLowerCase();
  if (
    mime === 'text/markdown' ||
    ((!mime || mime === 'text/plain') &&
      /\.(?:md|markdown|mdown)$/i.test(artifact?.name || artifact?.path || ''))
  )
    return 'markdown';
  if (mime === 'application/json' || mime.endsWith('+json')) return 'json';
  if (mime === 'text/plain') return 'text';
  return 'download';
}

export function workflowArtifactCollection(submission?: WorkflowSubmission) {
  const artifacts =
    submission?.artifacts.filter(
      (item): item is WorkflowSubmissionArtifact => typeof item !== 'string',
    ) ?? [];
  return { artifacts, count: artifacts.length };
}

export function workflowFeedbackContextKey(
  sessionId: string,
  flow: Pick<NonNullable<Session['flow']>, 'id' | 'nodeId' | 'instance'> | undefined,
  contextKey?: string,
) {
  return JSON.stringify([sessionId, flow?.id, flow?.nodeId, flow?.instance, contextKey ?? '']);
}

export async function submitWorkflowFeedback(
  contextKey: string,
  currentContextKey: () => string,
  submit: () => void | boolean | Promise<void | boolean>,
): Promise<'submitted' | 'failed' | 'stale'> {
  try {
    const result = await submit();
    if (currentContextKey() !== contextKey) return 'stale';
    return result === false ? 'failed' : 'submitted';
  } catch {
    return currentContextKey() === contextKey ? 'failed' : 'stale';
  }
}

export function workflowActivityHistory(session: Session) {
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  return (session.flow?.history ?? []).map((item) => ({
    nodeName: nodes.find((node) => node.id === item.nodeId)?.name ?? item.nodeId,
    outcome: item.outcome,
    at: item.at,
  }));
}

export function workflowNeedsRecovery(session: Session) {
  const flow = session.flow;
  return (
    ['failed', 'interrupted', 'awaiting_submission'].includes(flow?.status ?? '') ||
    session.assignment?.state === 'uncertain' ||
    flow?.actionResult?.awaitingDelivery === true ||
    ['pending', 'unknown', 'uncertain'].includes(String(flow?.actionResult?.deliveryStatus ?? ''))
  );
}

export function workflowRunOutput(session: Session) {
  const flow = session.flow;
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  if (!flow)
    return {
      submission: undefined,
      sourceNodeId: undefined,
      bindings: [] as NonNullable<(typeof nodes)[number]['presentationBindings']>,
    };
  const history = flow.history ?? [];
  const reference = flow.decisionSubmissionRef ?? flow.approvedSubmission?.sourceSubmissionRef;
  const source =
    reference &&
    history.find(
      (entry) =>
        entry.nodeId === reference.nodeId &&
        entry.instance === reference.instance &&
        entry.submission?.revision === reference.revision,
    );
  const latestApprovedGate = [...history]
    .reverse()
    .find((entry) => entry.outcome === 'approved' && entry.decisionSubmissionRef);
  const replyGateIndex = flow.approvedSubmission
    ? history.findIndex(
        (entry) =>
          entry.nodeId === flow.approvedSubmission!.reviewNodeId &&
          entry.instance === flow.approvedSubmission!.reviewInstance &&
          entry.outcome === 'approved',
      )
    : -1;
  const latestApprovedIndex = latestApprovedGate ? history.lastIndexOf(latestApprovedGate) : -1;
  const approvedReference =
    latestApprovedGate && latestApprovedIndex > replyGateIndex
      ? latestApprovedGate.decisionSubmissionRef
      : (flow.approvedSubmission?.sourceSubmissionRef ??
        latestApprovedGate?.decisionSubmissionRef ??
        (flow.approvedSubmission?.submission.nodeId && flow.approvedSubmission.submission.instance
          ? {
              nodeId: flow.approvedSubmission.submission.nodeId,
              instance: flow.approvedSubmission.submission.instance,
              revision: flow.approvedSubmission.submission.revision ?? 0,
            }
          : undefined));
  const approvedSourceIndex = approvedReference
    ? history.findIndex(
        (entry) =>
          entry.nodeId === approvedReference.nodeId &&
          entry.instance === approvedReference.instance &&
          (entry.submission?.revision ?? 0) === approvedReference.revision,
      )
    : -1;
  const approvedSource = approvedReference
    ? (history.find(
        (entry) =>
          entry.nodeId === approvedReference.nodeId &&
          entry.instance === approvedReference.instance &&
          (entry.submission?.revision ?? 0) === approvedReference.revision,
      )?.submission ??
      (flow.approvedSubmission?.submission?.nodeId === approvedReference.nodeId &&
      flow.approvedSubmission?.submission?.instance === approvedReference.instance &&
      (flow.approvedSubmission?.submission?.revision ?? 0) === approvedReference.revision
        ? flow.approvedSubmission.submission
        : undefined))
    : undefined;
  const reviewIndex = approvedReference
    ? history.findIndex(
        (entry) =>
          entry.outcome === 'approved' &&
          entry.decisionSubmissionRef?.nodeId === approvedReference.nodeId &&
          entry.decisionSubmissionRef.instance === approvedReference.instance &&
          entry.decisionSubmissionRef.revision === approvedReference.revision,
      )
    : -1;
  const historyAnchor = Math.max(approvedSourceIndex, reviewIndex);
  const newerActivityOutput =
    historyAnchor >= 0
      ? history
          .slice(historyAnchor + 1)
          .reverse()
          .find(
            (entry) =>
              entry.submission && nodes.find((node) => node.id === entry.nodeId)?.kind === 'agent',
          )?.submission
      : undefined;
  const latestSubmissionIsNewer =
    historyAnchor < 0 &&
    approvedSource &&
    flow.lastSubmission &&
    nodes.find((node) => node.id === flow.lastSubmission?.nodeId)?.kind === 'agent' &&
    (flow.lastSubmission.nodeId !== approvedSource.nodeId ||
      flow.lastSubmission.instance !== approvedSource.instance ||
      flow.lastSubmission.revision !== approvedSource.revision);
  const submission =
    flow.status === 'waiting_gate'
      ? reference
        ? source?.submission
        : flow.lastSubmission
      : approvedReference
        ? (newerActivityOutput ?? (latestSubmissionIsNewer ? flow.lastSubmission : approvedSource))
        : flow.lastSubmission;
  const sourceNodeId = submission?.nodeId;
  const sourceNode = sourceNodeId ? nodes.find((node) => node.id === sourceNodeId) : undefined;
  return {
    submission,
    sourceNodeId,
    bindings: sourceNode?.presentationBindings ?? [],
  };
}
