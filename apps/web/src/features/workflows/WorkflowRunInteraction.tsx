import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type {
  Session,
  WorkflowActivityReservation,
  WorkflowEvidenceRef,
  WorkflowHumanResponse,
  WorkflowHumanReview,
  WorkflowRun,
  WorkflowSubmission,
  WorkflowSubmissionArtifact,
} from '../../shared/api/runtime';
import { command } from '../../shared/api/runtime';
import { humanize } from '../../shared/lib/humanize';
import { toolName } from '../../shared/lib/tool-names';
import { WorkflowHumanTaskPanel } from './WorkflowHumanTaskPanel';
import { WorkflowRunComposition, WorkflowRunResultPanel } from './WorkflowRunComposition';
import { artifactMarkdownBlocks } from './artifact-markdown';
import {
  workflowActivityHistory,
  workflowArtifactCollection,
  workflowArtifactPreviewKind,
  approvalControlInvalidated,
  workflowDecisionLabel,
  workflowDecisionCapabilities,
  workflowNeedsRecovery,
  workflowRunOutput,
  workflowStatusLabel,
  workflowFieldLabel,
  workflowFeedbackContextKey,
  submitWorkflowFeedback,
} from './workflow-interaction';
import { hasConfiguredHumanTask } from './workflow-runs';
import './workflow-run-interaction.css';
import { formatDateTime } from '../../shared/lib/time';
import { approvalScopeLabel } from '../../shared/lib/approval-scope';
import { errorMessage } from '../../shared/lib/error';
import { contentBefore } from '../../shared/lib/proposed-change';
import { ProposedChange } from '../../shared/ui/ProposedChange';
import { countLabel, fileSize } from '../../shared/lib/number';
import { sessionRunWord } from '../../shared/lib/run-state';
import { RunWord } from '../../shared/ui/RunWord';
import { BrowserPane } from '../../shared/ui/BrowserPane';
import { InputRequestForm } from '../../shared/ui/InputRequestForm';

export type WorkflowInteractionActions = {
  approveGate?: (reservation?: WorkflowActivityReservation) => void;
  prepareActivityApproval?: () => Promise<WorkflowActivityReservation>;
  requiresActivityReservation?: boolean;
  canPrepareActivityApproval?: boolean;
  canShowPreparedActivityApproval?: boolean;
  approvalControlKey?: string;
  approvalContextKey?: string;
  requestChanges?: (feedback: string) => void | boolean | Promise<void | boolean>;
  continueRun?: () => void;
  pause?: () => void | Promise<void>;
  cancel?: () => void | Promise<void | boolean>;
  answerQuestion?: (
    questionId: string,
    outcome: string,
    values: Record<string, unknown>,
  ) => void | Promise<unknown>;
  /** Sends a command to the run's browser, for a request that shows it. */
  browser?: (
    action: 'closeBrowser' | 'controlBrowser' | 'browserInput',
    input?: object,
  ) => Promise<unknown>;
  decideTool?: (approvalId: string, allow: boolean) => void;
  allowAlwaysTool?: (approvalId: string) => void;
  refreshDiff?: () => void;
  startRun?: () => void;
  rework?: () => void;
  loadWorkflowRun?: (compositionOffset?: number) => Promise<WorkflowRun | null>;
  submitHumanResponse?: (values: Record<string, unknown>) => Promise<WorkflowHumanResponse>;
  captureHumanDocument?: (file: File) => Promise<WorkflowEvidenceRef>;
  prepareHumanReview?: (input: {
    responseId: string;
    outcomeId: string;
    targetNodeId?: string;
  }) => Promise<WorkflowHumanReview>;
  decideHumanOutcome?: (input: {
    outcomeId: string;
    responseId: string;
    reviewedMaterialDigest: string;
    activityReservationId?: string;
    activityReservationDigest?: string;
  }) => Promise<void>;
};

export function workflowHumanTaskActions(session: Session): Partial<WorkflowInteractionActions> {
  const workflowRunId = session.flow?.id;
  const instance = session.flow?.instance;
  if (!workflowRunId || !instance) return {};
  return {
    loadWorkflowRun: async (compositionOffset) =>
      (
        await command('getWorkflowRun', {
          workflowRunId,
          ...(compositionOffset !== undefined ? { compositionOffset } : {}),
        })
      ).result,
    submitHumanResponse: async (values) =>
      (await command('submitWorkflowHumanResponse', { workflowRunId, instance, values })).result,
    captureHumanDocument: async (file) => {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Couldn’t read this file.'));
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.readAsDataURL(file);
      });
      const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const mime =
        file.type ||
        (/\.pdf$/i.test(file.name)
          ? 'application/pdf'
          : /\.json$/i.test(file.name)
            ? 'application/json'
            : /\.md$/i.test(file.name)
              ? 'text/markdown'
              : 'text/plain');
      return (
        await command('captureWorkflowEvidence', {
          workflowRunId,
          instance,
          producer: 'document',
          name: file.name,
          mime,
          data,
        })
      ).result;
    },
    prepareHumanReview: async ({ responseId, outcomeId, targetNodeId }) =>
      (
        await command('prepareWorkflowHumanReview', {
          workflowRunId,
          instance,
          responseId,
          outcomeId,
          ...(targetNodeId ? { targetNodeId } : {}),
        })
      ).result,
    decideHumanOutcome: async ({
      outcomeId,
      responseId,
      reviewedMaterialDigest,
      activityReservationId,
      activityReservationDigest,
    }) => {
      await command('decideWorkflowRun', {
        workflowRunId,
        instance,
        outcomeId,
        responseId,
        reviewedMaterialDigest,
        ...(activityReservationId ? { activityReservationId } : {}),
        ...(activityReservationDigest ? { activityReservationDigest } : {}),
      });
    },
  };
}

function InlineMarkdown({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|@\[[^\]\n]{1,100}\]\(user:[\w.@-]{1,200}\))/g)
        .map((part, index) => {
          // A comment's `@[Name](user:id)` shows as the name, marked as a mention.
          if (part.startsWith('@['))
            return (
              <span key={index} className="markdown-mention">
                @{part.slice(2, part.indexOf(']('))}
              </span>
            );
          if (part.startsWith('`') && part.endsWith('`'))
            return <code key={index}>{part.slice(1, -1)}</code>;
          if (part.startsWith('**') && part.endsWith('**'))
            return <strong key={index}>{part.slice(2, -2)}</strong>;
          return part;
        })}
    </>
  );
}

export function WorkflowArtifactContent({
  text,
  sectionLabels = false,
}: {
  text: string;
  sectionLabels?: boolean;
}) {
  const blocks = artifactMarkdownBlocks(text);
  // Headings count from the document's shallowest one, so a description that
  // starts at "####" still nests under the page's own headings without gaps.
  const top = Math.min(
    ...blocks.flatMap((block) => (block.kind === 'heading' ? [block.level] : [])),
  );
  return (
    <article className="workflow-markdown artifact-markdown">
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          const depth = block.level - top;
          const Heading = depth <= 0 ? 'h2' : depth === 1 ? 'h3' : 'h4';
          return (
            <Heading key={index}>
              <InlineMarkdown text={block.text} />
            </Heading>
          );
        }
        if (block.kind === 'code')
          return (
            <pre key={index}>
              <code>{block.text}</code>
            </pre>
          );
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List key={index}>
              {block.items.map((item, i) => (
                <li key={i}>
                  <InlineMarkdown text={item} />
                </li>
              ))}
            </List>
          );
        }
        if (block.kind === 'table')
          return (
            <div className="workflow-artifact-table" key={index}>
              <table>
                <thead>
                  <tr>
                    {block.headers.map((cell, i) => (
                      <th key={i}>
                        <InlineMarkdown text={cell} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci}>
                          <InlineMarkdown text={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        // Emphasize an existing short prose label without interpreting its meaning.
        const label = sectionLabels
          ? block.text.match(/^([\p{L}][\p{L}\p{N} ()/-]{0,47}:)([ \t]+)([\s\S]+)$/u)
          : null;
        return (
          <p key={index} className={label ? 'workflow-labelled-paragraph' : undefined}>
            {label ? (
              <>
                <strong className="workflow-paragraph-label">{label[1]}</strong>
                {label[2]}
                <InlineMarkdown text={label[3]} />
              </>
            ) : (
              <InlineMarkdown text={block.text} />
            )}
          </p>
        );
      })}
    </article>
  );
}

function submissionIdentity(submission: WorkflowSubmission) {
  return `${submission.nodeId ?? ''}:${submission.instance ?? ''}:${submission.revision ?? ''}`;
}

function SubmissionCollections({
  sessionId,
  submission,
  label,
  primaryArtifactId,
  onInspectionChange,
  onStaleChange,
}: {
  sessionId: string;
  submission?: WorkflowSubmission;
  label?: string;
  primaryArtifactId?: string;
  onInspectionChange: (open: boolean) => void;
  onStaleChange: (stale: boolean) => void;
}) {
  const [inspectedSubmission, setInspectedSubmission] = useState<WorkflowSubmission>();
  const [inspectedSessionId, setInspectedSessionId] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [referenceIndex, setReferenceIndex] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const readerRef = useRef<HTMLElement>(null);
  const sourceSessionId = inspectedSessionId || sessionId;
  const sessionIdentity = useRef(sessionId);
  const inspectedArtifacts = useMemo(
    () =>
      inspectedSubmission?.artifacts.filter(
        (item): item is WorkflowSubmissionArtifact => typeof item !== 'string',
      ) ?? [],
    [inspectedSubmission],
  );
  const currentArtifacts = useMemo(
    () => workflowArtifactCollection(submission).artifacts,
    [submission],
  );
  const inspectedPrimary =
    inspectedArtifacts.find((item) => item.id === primaryArtifactId) ?? inspectedArtifacts[0];
  const currentPrimary =
    currentArtifacts.find((item) => item.id === primaryArtifactId) ?? currentArtifacts[0];
  const rowArtifacts = currentArtifacts.length ? currentArtifacts : inspectedArtifacts;
  const inspectedReferences = inspectedSubmission?.references ?? [];
  const currentReferences = submission?.references ?? [];
  const rowReferences = currentReferences.length ? currentReferences : inspectedReferences;
  const selectedReference =
    referenceIndex === null ? undefined : inspectedReferences[referenceIndex];
  const selected =
    referenceIndex === null
      ? (inspectedArtifacts.find((item) => item.id === selectedId) ?? inspectedPrimary)
      : undefined;
  const stale =
    !!inspectedSubmission &&
    (!submission || submissionIdentity(inspectedSubmission) !== submissionIdentity(submission));
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [showSource, setShowSource] = useState(false);
  const previewKind = workflowArtifactPreviewKind(selected);
  const markdown = previewKind === 'markdown';
  const plain = previewKind === 'text';
  const json = previewKind === 'json';
  const supportedText = previewKind !== 'download';
  async function downloadSelected() {
    if (!selected) return;
    setDownloadError('');
    try {
      const response = await fetch(
        `/api/context/${encodeURIComponent(sourceSessionId)}/${encodeURIComponent(selected.id)}`,
      );
      if (!response.ok) throw new Error('Couldn’t download this file.');
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = selected.name;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setDownloadError(errorMessage(reason));
    }
  }
  useEffect(() => {
    if (sessionIdentity.current === sessionId) return;
    sessionIdentity.current = sessionId;
    setInspectedSubmission(undefined);
    setInspectedSessionId('');
  }, [sessionId]);
  useEffect(() => {
    onInspectionChange(!!inspectedSubmission);
    if (inspectedSubmission) readerRef.current?.focus({ preventScroll: true });
  }, [inspectedSubmission, onInspectionChange]);
  useEffect(() => {
    onStaleChange(!!inspectedSubmission && stale);
  }, [inspectedSubmission, stale, onStaleChange]);
  useEffect(() => {
    readerRef.current
      ?.querySelector<HTMLElement>('nav [aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [inspectedSubmission, selected?.id, referenceIndex]);
  useEffect(() => {
    setError('');
    setDownloadError('');
    setShowSource(false);
    if (!selected || !supportedText) {
      setContent('');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setContent('');
    setLoading(true);
    setError('');
    void fetch(
      `/api/context/${encodeURIComponent(sourceSessionId)}/${encodeURIComponent(selected.id)}`,
      {
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error('This file isn’t available.');
        return response.text();
      })
      .then((text) => {
        if (!controller.signal.aborted) setContent(text);
      })
      .catch((reason: Error) => {
        if (!controller.signal.aborted && reason.name !== 'AbortError') setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    selected?.id,
    sourceSessionId,
    supportedText,
    inspectedSubmission && submissionIdentity(inspectedSubmission),
  ]);
  if (!currentArtifacts.length && !inspectedArtifacts.length && !rowReferences.length) return null;
  let rendered = content;
  if (json && content) {
    try {
      rendered = JSON.stringify(JSON.parse(content), null, 2);
    } catch {
      /* Show malformed captured JSON verbatim. */
    }
  }
  return (
    <>
      <div className="workflow-collection-controls">
        {rowArtifacts.length > 0 && (
          <div className="workflow-files-row" aria-label="Captured output collection">
            <button
              type="button"
              className="workflow-inspector-open secondary"
              ref={opener}
              aria-label={`Open ${label ?? 'captured files'} collection, ${countLabel(rowArtifacts.length, 'item')}`}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setReferenceIndex(null);
                setSelectedId((currentPrimary ?? inspectedPrimary)?.id ?? '');
                setInspectedSessionId(sessionId);
                setInspectedSubmission(
                  currentArtifacts.length > 0 ? submission : (inspectedSubmission ?? submission),
                );
              }}
            >
              {label ?? 'Files'} · {rowArtifacts.length}
            </button>
          </div>
        )}
        {rowReferences.length > 0 && (
          <button
            type="button"
            className="workflow-reference-open workflow-inspector-open secondary"
            aria-label={`Open references, ${countLabel(rowReferences.length, 'reference')}`}
            onClick={(event) => {
              opener.current = event.currentTarget;
              setReferenceIndex(0);
              setInspectedSessionId(sessionId);
              setInspectedSubmission(
                currentReferences.length > 0 ? submission : inspectedSubmission,
              );
            }}
          >
            References · {rowReferences.length}
          </button>
        )}
      </div>
      {inspectedSubmission && (
        <section
          ref={readerRef}
          className="workflow-inspector"
          aria-labelledby="workflow-inspector-title"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            setInspectedSubmission(undefined);
            opener.current?.focus({ preventScroll: true });
          }}
        >
          <header>
            <div>
              <small>
                {inspectedSubmission.step ?? 'Step output'} · version{' '}
                {inspectedSubmission.revision ?? 'unknown'}
              </small>
              <h2 id="workflow-inspector-title">
                {referenceIndex === null ? (label ?? 'Files') : 'References'}
              </h2>
            </div>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setInspectedSubmission(undefined);
                opener.current?.focus({ preventScroll: true });
              }}
            >
              Back to activity
            </button>
          </header>
          {stale && (
            <p className="workflow-inspector-stale" role="status">
              This captured revision has been superseded. You are still inspecting the reviewed
              content.
              {currentArtifacts.length > 0 || currentReferences.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setReferenceIndex(
                      referenceIndex !== null && currentReferences.length > 0
                        ? 0
                        : currentArtifacts.length > 0
                          ? null
                          : 0,
                    );
                    setSelectedId(currentPrimary?.id ?? '');
                    setInspectedSessionId(sessionId);
                    if (submission) setInspectedSubmission(submission);
                  }}
                >
                  Open current revision
                </button>
              ) : (
                <span>This step has no files or references yet.</span>
              )}
            </p>
          )}
          <div className="workflow-inspector-content">
            <nav aria-label="Captured output collections">
              {referenceIndex === null &&
                inspectedArtifacts.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-current={item.id === selected?.id ? 'true' : undefined}
                    onClick={() => {
                      setReferenceIndex(null);
                      setSelectedId(item.id);
                    }}
                  >
                    {item.name}
                  </button>
                ))}
              {referenceIndex !== null &&
                inspectedReferences.map((ref, index) => (
                  <button
                    type="button"
                    key={`reference:${index}`}
                    aria-current={referenceIndex === index ? 'true' : undefined}
                    onClick={() => setReferenceIndex(index)}
                  >
                    {ref.path}:{ref.startLine}–{ref.endLine}
                  </button>
                ))}
            </nav>
            <section aria-label={referenceIndex === null ? 'Selected file' : 'Selected reference'}>
              {selectedReference && (
                <>
                  <div className="workflow-material-meta">
                    <span>
                      {selectedReference.path}:{selectedReference.startLine}–
                      {selectedReference.endLine}
                    </span>
                  </div>
                  <div className="workflow-material-body">
                    <pre>{selectedReference.text}</pre>
                  </div>
                </>
              )}
              {selected && (
                <>
                  <div className="workflow-material-meta">
                    <span>{selected.name}</span>
                    {markdown && (
                      <button
                        type="button"
                        aria-pressed={showSource}
                        onClick={() => setShowSource((value) => !value)}
                      >
                        {showSource ? 'Preview' : 'Source'}
                      </button>
                    )}
                    <button type="button" onClick={() => void downloadSelected()}>
                      Download
                    </button>
                  </div>
                  <div className="workflow-material-body" aria-live="polite">
                    {loading ? (
                      <p>Loading file…</p>
                    ) : error ? (
                      <div role="alert">
                        <p>{error}</p>
                        <button type="button" onClick={() => void downloadSelected()}>
                          Download file
                        </button>
                      </div>
                    ) : markdown && !showSource ? (
                      <WorkflowArtifactContent text={content} />
                    ) : markdown || plain || json ? (
                      <pre>{rendered}</pre>
                    ) : (
                      <p>This file can’t be previewed here. Download it to open it.</p>
                    )}
                  </div>
                  {downloadError && <p role="alert">{downloadError}</p>}
                  <details className="workflow-inspector-metadata">
                    <summary>File details</summary>
                    <dl>
                      <div>
                        <dt>Path</dt>
                        <dd>{selected.path}</dd>
                      </div>
                      <div>
                        <dt>Type</dt>
                        <dd>{selected.mime || 'Unknown'}</dd>
                      </div>
                      <div>
                        <dt>Size</dt>
                        <dd>{fileSize(selected.size ?? 0)}</dd>
                      </div>
                    </dl>
                  </details>
                </>
              )}
            </section>
          </div>
        </section>
      )}
    </>
  );
}

export function WorkflowRunInteraction({
  session,
  working: hostWorking = false,
  actions = {},
  activityReservation,
  onRecovery,
  onOpenWorkflowRun,
  hasRunPage = true,
  showState = true,
  actionError,
  workflowLabel,
}: {
  session: Session;
  working?: boolean;
  actions?: WorkflowInteractionActions;
  activityReservation?: WorkflowActivityReservation;
  onRecovery?: () => void;
  onOpenWorkflowRun?: (runId: string) => void;
  /** False when the run is a ticket's or chat's own, which has no run page to open. */
  hasRunPage?: boolean;
  /** False where the run's word is already shown above, as on a ticket's run. */
  showState?: boolean;
  actionError?: string;
  workflowLabel?: (workflowId: string) => string | undefined;
}) {
  const flow = session.flow;
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  const node = flow ? nodes.find((item) => item.id === flow.nodeId) : undefined;
  const { submission, bindings } = workflowRunOutput(session);
  const [feedback, setFeedback] = useState('');
  const [feedbackDraftContext, setFeedbackDraftContext] = useState('');
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [showFeedback, setShowFeedback] = useState(false);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [summaryOverflows, setSummaryOverflows] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectionStale, setInspectionStale] = useState(false);
  const working = hostWorking || inspectionStale;
  const [preparedReservation, setPreparedReservation] = useState<WorkflowActivityReservation>();
  const [preparedReservationGate, setPreparedReservationGate] = useState('');
  const [preparedReservationContext, setPreparedReservationContext] = useState('');
  const [reservationError, setReservationError] = useState('');
  const [reservationBusy, setReservationBusy] = useState(false);
  const [humanValues, setHumanValues] = useState<Record<string, unknown>>({});
  const [humanValuesContext, setHumanValuesContext] = useState('');
  const [humanRun, setHumanRun] = useState<WorkflowRun | null>(null);
  const [humanResponse, setHumanResponse] = useState<WorkflowHumanResponse>();
  const [humanResponseId, setHumanResponseId] = useState('');
  const [humanResponseContext, setHumanResponseContext] = useState('');
  const [humanReview, setHumanReview] = useState<WorkflowHumanReview>();
  const [humanReviewContext, setHumanReviewContext] = useState('');
  const [humanOutcomeId, setHumanOutcomeId] = useState('');
  const [humanOutcomeContext, setHumanOutcomeContext] = useState('');
  const [humanTaskBusy, setHumanTaskBusy] = useState(false);
  const [humanTaskError, setHumanTaskError] = useState('');
  const [humanLeaseClock, setHumanLeaseClock] = useState(Date.now());
  const [compositionOffset, setCompositionOffset] = useState<number>();
  const [workflowRunReadError, setWorkflowRunReadError] = useState('');
  const [workflowResult, setWorkflowResult] = useState<{
    contextKey: string;
    result: Record<string, unknown>;
    resultDigest: string;
  } | null>(null);
  const [workflowResultBusy, setWorkflowResultBusy] = useState(false);
  const [workflowResultError, setWorkflowResultError] = useState('');
  const reservationRequest = useRef(0);
  const humanMaterialGeneration = useRef(0);
  const workflowRunGeneration = useRef(0);
  const workflowResultGeneration = useRef(0);
  const humanTaskContext = useRef('');
  const workflowRunContext = useRef('');
  const committedWorkflowRunContext = useRef('');
  const workflowRunRef = useRef<WorkflowRun | null>(null);
  const committedHumanDraftContext = useRef('');
  const humanTaskCanOperateRef = useRef(false);
  const humanTaskWasOperable = useRef(false);
  const feedbackRequest = useRef(0);
  const feedbackPending = useRef(false);
  const workflowRunLoader = useRef(actions.loadWorkflowRun);
  workflowRunLoader.current = actions.loadWorkflowRun;
  const details = submission?.details ?? {};
  const detailBindings = bindings.filter(
    (binding) =>
      binding.source === 'detail' && binding.field && Object.hasOwn(details, binding.field),
  );
  const artifactBinding = bindings.find((binding) => binding.source === 'artifact');
  const outgoingEdges = flow
    ? (session.workflow?.edges ?? []).filter((edge) => edge.from === flow.nodeId)
    : [];
  // Presentation is governed by the persisted review material and the gate's
  // declared presentation bindings. Downstream node operations do not shape it.
  const visibleDetailBindings = detailBindings;
  const primaryDetail = visibleDetailBindings.find((binding) => binding.primary);
  const decisions = flow
    ? workflowDecisionCapabilities(flow.nodeId ?? '', session.workflow?.edges ?? [], {
        required: !!flow.decisionSubmissionRef,
        available: !!submission,
      })
    : { approve: false, requestChanges: false };
  const canRevise = decisions.requestChanges;
  const approvalMaterialRequired = !!flow?.decisionSubmissionRef;
  const approvalReady = decisions.approve && (!approvalMaterialRequired || !!submission);
  const otherDetailEntries = Object.entries(details).filter(
    ([key]) => !visibleDetailBindings.some((binding) => binding.field === key),
  );
  const summaryBinding = bindings.find((binding) => binding.source === 'summary');
  const summaryLabel = summaryBinding?.label;
  const discloseSummary = Boolean(
    primaryDetail ||
    (otherDetailEntries.length === 1 && !visibleDetailBindings.length && !summaryBinding?.primary),
  );
  useEffect(() => {
    const element = summaryRef.current;
    if (!element || summaryExpanded) return;
    const measure = () => setSummaryOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [submission?.summary, summaryExpanded, inspecting, discloseSummary]);
  const deliveryStatus = String(flow?.actionResult?.deliveryStatus ?? '');
  const deliveryNeedsAttention =
    flow?.actionResult?.awaitingDelivery === true ||
    ['pending', 'unknown', 'uncertain'].includes(deliveryStatus);
  const recoveryNeeded = workflowNeedsRecovery(session);
  const hasBlockingState =
    ['failed', 'interrupted', 'awaiting_submission'].includes(flow?.status ?? '') ||
    session.assignment?.state === 'uncertain';
  const humanTaskKey =
    flow?.status === 'waiting_gate' && node && hasConfiguredHumanTask(node)
      ? `${flow.id}:${node.id}:${flow.instance}`
      : '';
  const workflowRunContextKey = JSON.stringify([
    session.id,
    flow?.id,
    flow?.instance,
    actions.approvalContextKey,
    actions.approvalControlKey,
  ]);
  workflowRunContext.current = workflowRunContextKey;
  const humanTaskCanLoad = Boolean(humanTaskKey && actions.loadWorkflowRun);
  const hasCompositionNodes = nodes.some((item) =>
    ['child', 'parallel', 'map'].includes(String(item.kind)),
  );
  const workflowRunCanLoad = Boolean(
    flow?.id &&
    flow?.instance &&
    actions.loadWorkflowRun &&
    (humanTaskCanLoad || hasCompositionNodes || flow.status === 'completed'),
  );
  const currentHumanRun =
    humanRun && humanRun.id === flow?.id && humanRun.instance === flow?.instance ? humanRun : null;
  workflowRunRef.current = currentHumanRun;
  const canReadWorkflowResult = Boolean(
    currentHumanRun?.workflowRunResultEligible === true &&
    actions.approvalControlKey &&
    (session.lease?.expiresAt ?? 0) > humanLeaseClock,
  );
  const humanTaskCanOperate = Boolean(
    humanTaskCanLoad &&
    actions.submitHumanResponse &&
    actions.prepareHumanReview &&
    actions.decideHumanOutcome &&
    (actions.canShowPreparedActivityApproval ?? true) &&
    currentHumanRun?.humanTaskReviewerEligible === true &&
    (session.lease?.expiresAt ?? 0) > humanLeaseClock,
  );
  humanTaskCanOperateRef.current = humanTaskCanOperate;
  const humanTaskDraftContextKey = `${humanTaskKey}:${actions.approvalContextKey ?? ''}`;
  const humanTaskContextKey = `${humanTaskKey}:${actions.approvalContextKey ?? ''}:${actions.approvalControlKey ?? ''}`;
  humanTaskContext.current = humanTaskContextKey;
  useEffect(() => {
    if (!workflowRunCanLoad) return;
    const timer = window.setInterval(() => setHumanLeaseClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [workflowRunCanLoad]);
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const generation = ++workflowRunGeneration.current;
    const contextKey = workflowRunContextKey;
    if (committedWorkflowRunContext.current !== contextKey) {
      committedWorkflowRunContext.current = contextKey;
      setHumanRun(null);
      setCompositionOffset(undefined);
      setWorkflowRunReadError('');
      workflowResultGeneration.current += 1;
      setWorkflowResult(null);
      setWorkflowResultError('');
      if (compositionOffset !== undefined) {
        return () => {
          active = false;
        };
      }
    }
    if (!workflowRunCanLoad || !workflowRunLoader.current || !flow?.id || !flow.instance) {
      setHumanRun(null);
      return () => {
        active = false;
      };
    }
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const run = await workflowRunLoader.current?.(compositionOffset);
        if (
          active &&
          generation === workflowRunGeneration.current &&
          workflowRunContext.current === contextKey &&
          run?.id === flow.id &&
          run.instance === flow.instance
        ) {
          setHumanRun(run);
          setWorkflowRunReadError('');
          if (
            Number.isInteger(run.compositionAttemptsOffset) &&
            run.compositionAttemptsOffset !== compositionOffset
          )
            setCompositionOffset(run.compositionAttemptsOffset);
        }
      } catch (caught) {
        if (
          active &&
          generation === workflowRunGeneration.current &&
          workflowRunContext.current === contextKey
        ) {
          setHumanRun(null);
          workflowResultGeneration.current += 1;
          setWorkflowResult(null);
          setWorkflowResultError('');
          setWorkflowRunReadError(errorMessage(caught));
        }
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [workflowRunContextKey, workflowRunCanLoad, compositionOffset]);
  useEffect(() => {
    if (
      !currentHumanRun ||
      currentHumanRun.status !== 'completed' ||
      !currentHumanRun.resultDigest ||
      !canReadWorkflowResult
    ) {
      workflowResultGeneration.current += 1;
      setWorkflowResult(null);
      setWorkflowResultError('');
      setWorkflowResultBusy(false);
      return;
    }
    if (workflowResult?.contextKey !== workflowRunContextKey) {
      workflowResultGeneration.current += 1;
      setWorkflowResult(null);
    }
  }, [
    currentHumanRun?.id,
    currentHumanRun?.status,
    currentHumanRun?.resultDigest,
    canReadWorkflowResult,
    workflowRunContextKey,
    workflowResult?.contextKey,
  ]);
  async function readWorkflowResult() {
    if (!currentHumanRun || !canReadWorkflowResult || !currentHumanRun.resultDigest) return;
    const runId = currentHumanRun.id;
    const digest = currentHumanRun.resultDigest;
    const contextKey = workflowRunContextKey;
    const generation = ++workflowResultGeneration.current;
    setWorkflowResultBusy(true);
    setWorkflowResultError('');
    try {
      const response = await command('getWorkflowRunResult', { workflowRunId: runId });
      const latest = workflowRunRef.current;
      if (
        generation === workflowResultGeneration.current &&
        workflowRunContext.current === contextKey &&
        latest?.id === runId &&
        latest.status === 'completed' &&
        latest.resultDigest === digest &&
        latest.workflowRunResultEligible === true &&
        (session.lease?.expiresAt ?? 0) > Date.now() &&
        response.result.resultDigest === digest
      ) {
        setWorkflowResult({ contextKey, result: response.result.result, resultDigest: digest });
      }
    } catch (caught) {
      if (
        generation === workflowResultGeneration.current &&
        workflowRunContext.current === contextKey &&
        workflowRunRef.current?.id === runId
      )
        setWorkflowResultError(errorMessage(caught));
    } finally {
      if (generation === workflowResultGeneration.current) setWorkflowResultBusy(false);
    }
  }
  useEffect(() => {
    humanMaterialGeneration.current += 1;
    if (committedHumanDraftContext.current !== humanTaskDraftContextKey) {
      committedHumanDraftContext.current = humanTaskDraftContextKey;
      setHumanValues({});
      setHumanValuesContext(humanTaskDraftContextKey);
    }
    setHumanResponse(undefined);
    setHumanResponseId('');
    setHumanResponseContext('');
    setHumanReview(undefined);
    setHumanReviewContext('');
    setHumanOutcomeId('');
    setHumanOutcomeContext('');
  }, [humanTaskContextKey, humanTaskDraftContextKey]);
  useEffect(() => {
    if (humanTaskCanOperate) {
      humanTaskWasOperable.current = true;
      return;
    }
    const controlWasLost = humanTaskWasOperable.current;
    humanTaskWasOperable.current = false;
    if (!controlWasLost) return;
    humanMaterialGeneration.current += 1;
    setHumanReview(undefined);
    setHumanReviewContext('');
    setHumanResponse(undefined);
    setHumanResponseId('');
    setHumanResponseContext('');
    setHumanOutcomeId('');
    setHumanOutcomeContext('');
  }, [humanTaskCanOperate]);
  function invalidateHumanMaterial() {
    humanMaterialGeneration.current += 1;
    setHumanResponse(undefined);
    setHumanResponseId('');
    setHumanResponseContext('');
    setHumanOutcomeId('');
    setHumanOutcomeContext('');
    setHumanReview(undefined);
    setHumanReviewContext('');
  }
  useEffect(() => setSummaryExpanded(false), [submission && submissionIdentity(submission)]);
  const currentHumanResponse =
    humanResponseContext === humanTaskContextKey && humanResponseId
      ? humanResponse?.id === humanResponseId
        ? humanResponse
        : currentHumanRun?.humanResponses?.find((response) => response.id === humanResponseId)
      : undefined;
  const currentHumanEvidence = (currentHumanRun ? (currentHumanRun.evidence ?? []) : []).filter(
    (item) => item.source.nodeId === node?.id && item.source.attemptInstance === flow?.instance,
  );
  async function refreshHumanRun(
    contextKey: string,
    generation: number,
    instance: string,
    workflowRunId: string,
  ) {
    const isCurrentRequest = () =>
      humanTaskCanOperateRef.current &&
      humanTaskContext.current === contextKey &&
      humanMaterialGeneration.current === generation;
    if (!isCurrentRequest()) return undefined;
    const run = await workflowRunLoader.current?.(compositionOffset);
    if (run && isCurrentRequest() && run.id === workflowRunId && run.instance === instance)
      setHumanRun(run);
    return run;
  }
  async function submitConfiguredResponse() {
    if (!actions.submitHumanResponse || !flow?.instance) return;
    const generation = humanMaterialGeneration.current;
    const contextKey = humanTaskContextKey;
    const instance = flow.instance;
    const workflowRunId = flow.id;
    const response = await actions.submitHumanResponse(humanValues);
    if (
      generation === humanMaterialGeneration.current &&
      humanTaskCanOperateRef.current &&
      contextKey === humanTaskContext.current &&
      instance === flow?.instance &&
      workflowRunId === flow?.id
    ) {
      setHumanResponse(response);
      setHumanResponseId(response.id);
      setHumanResponseContext(contextKey);
      setHumanReview(undefined);
      setHumanReviewContext('');
    }
    await refreshHumanRun(contextKey, generation, instance, workflowRunId);
  }
  async function captureConfiguredDocument(file?: File) {
    if (!file || !actions.captureHumanDocument) return;
    const generation = humanMaterialGeneration.current;
    const contextKey = humanTaskContextKey;
    const instance = flow?.instance;
    const workflowRunId = flow?.id;
    setHumanReview(undefined);
    setHumanReviewContext('');
    await actions.captureHumanDocument(file);
    if (
      instance &&
      workflowRunId &&
      generation === humanMaterialGeneration.current &&
      humanTaskCanOperateRef.current &&
      contextKey === humanTaskContext.current &&
      instance === flow?.instance &&
      workflowRunId === flow?.id
    ) {
      setHumanResponse(undefined);
      setHumanResponseId('');
      setHumanResponseContext('');
      setHumanReview(undefined);
      setHumanReviewContext('');
      setHumanOutcomeId('');
      setHumanOutcomeContext('');
    }
    if (instance && workflowRunId)
      await refreshHumanRun(contextKey, generation, instance, workflowRunId);
  }
  async function readConfiguredEvidence(evidenceId: string, name: string) {
    const result = await command('readWorkflowEvidence', { workflowRunId: flow!.id, evidenceId });
    const bytes = Uint8Array.from(atob(result.result.data), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: result.result.evidence.mediaType }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function prepareConfiguredOutcome(outcomeId: string) {
    if (!actions.prepareHumanReview || !flow?.instance || !currentHumanResponse) return;
    const generation = humanMaterialGeneration.current;
    const contextKey = humanTaskContextKey;
    const responseId = currentHumanResponse.id;
    const instance = flow.instance;
    const workflowRunId = flow.id;
    const route =
      outgoingEdges.find((edge) => edge.outcome === outcomeId) ??
      outgoingEdges.find((edge) => ['*', 'default'].includes(edge.outcome));
    const review = await actions.prepareHumanReview({
      responseId,
      outcomeId,
      ...(route ? { targetNodeId: route.to } : {}),
    });
    if (
      generation === humanMaterialGeneration.current &&
      humanTaskCanOperateRef.current &&
      contextKey === humanTaskContext.current &&
      instance === flow?.instance &&
      workflowRunId === flow?.id &&
      responseId === currentHumanResponse?.id &&
      outcomeId === humanOutcomeId &&
      contextKey === humanOutcomeContext
    ) {
      setHumanReview(review);
      setHumanReviewContext(contextKey);
    }
  }
  async function decideConfiguredOutcome() {
    if (
      !actions.decideHumanOutcome ||
      !humanReview ||
      humanReviewContext !== humanTaskContextKey ||
      !humanOutcomeId ||
      humanOutcomeContext !== humanTaskContextKey
    )
      return;
    await actions.decideHumanOutcome({
      outcomeId: humanOutcomeId,
      responseId: humanReview.response.id,
      reviewedMaterialDigest: humanReview.materialDigest,
      ...(humanReview.reservation
        ? {
            activityReservationId: humanReview.reservation.id,
            activityReservationDigest: humanReview.reservation.digest,
          }
        : {}),
    });
    setHumanReview(undefined);
    setHumanReviewContext('');
    setHumanResponse(undefined);
    setHumanResponseId('');
    setHumanResponseContext('');
    setHumanOutcomeId('');
    setHumanOutcomeContext('');
    if (flow?.instance && flow.id)
      await refreshHumanRun(
        humanTaskContextKey,
        humanMaterialGeneration.current,
        flow.instance,
        flow.id,
      );
  }
  async function performHumanTask(action: () => Promise<void>) {
    if (working || humanTaskBusy || !humanTaskCanOperate) return;
    setHumanTaskBusy(true);
    setHumanTaskError('');
    try {
      await action();
    } catch (error) {
      setHumanTaskError(errorMessage(error));
    } finally {
      setHumanTaskBusy(false);
    }
  }
  const approvalGateKey = JSON.stringify([
    session.id,
    flow?.id,
    flow?.nodeId,
    flow?.instance,
    flow?.decisionSubmissionRef,
    submission ? submissionIdentity(submission) : undefined,
  ]);
  const feedbackContextKey = workflowFeedbackContextKey(
    session.id,
    flow,
    JSON.stringify([
      actions.approvalContextKey,
      flow?.decisionSubmissionRef,
      submission ? submissionIdentity(submission) : undefined,
    ]),
  );
  const feedbackContext = useRef(feedbackContextKey);
  if (feedbackContext.current !== feedbackContextKey) {
    feedbackContext.current = feedbackContextKey;
    feedbackRequest.current += 1;
    feedbackPending.current = false;
  }
  useEffect(() => {
    setFeedback('');
    setFeedbackDraftContext(feedbackContextKey);
    setFeedbackError('');
    setShowFeedback(false);
    setFeedbackBusy(false);
  }, [feedbackContextKey]);
  const feedbackValue = feedbackDraftContext === feedbackContextKey ? feedback : '';
  async function submitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      working ||
      flow?.status !== 'waiting_gate' ||
      !canRevise ||
      !actions.requestChanges ||
      !feedbackValue.trim() ||
      feedbackPending.current
    )
      return;
    const request = ++feedbackRequest.current;
    const contextKey = feedbackContextKey;
    const value = feedbackValue;
    feedbackPending.current = true;
    setFeedbackBusy(true);
    setFeedbackError('');
    try {
      const outcome = await submitWorkflowFeedback(
        contextKey,
        () => feedbackContext.current,
        () => actions.requestChanges!(value),
      );
      if (outcome === 'failed') {
        if (request === feedbackRequest.current && contextKey === feedbackContext.current)
          setFeedbackError('Request could not be sent. Your draft is still here.');
        return;
      }
      if (
        outcome === 'submitted' &&
        request === feedbackRequest.current &&
        contextKey === feedbackContext.current
      ) {
        setFeedback('');
        setShowFeedback(false);
      }
    } finally {
      if (request === feedbackRequest.current && contextKey === feedbackContext.current) {
        feedbackPending.current = false;
        setFeedbackBusy(false);
      }
    }
  }
  const canPrepareApproval = Boolean(
    actions.requiresActivityReservation &&
    actions.prepareActivityApproval &&
    actions.approveGate &&
    (actions.canPrepareActivityApproval ?? true),
  );
  const canShowPreparedApproval = actions.canShowPreparedActivityApproval ?? canPrepareApproval;
  const currentApprovalGate = useRef(approvalGateKey);
  const currentCanPrepareApproval = useRef(canPrepareApproval);
  const currentApprovalContext = useRef(actions.approvalContextKey ?? '');
  const approvalControlState = useRef({
    gateKey: approvalGateKey,
    canPrepare: canPrepareApproval,
    canShow: canShowPreparedApproval,
    controlKey: actions.approvalControlKey,
    contextKey: actions.approvalContextKey,
  });
  const nextApprovalControlState = {
    gateKey: approvalGateKey,
    canPrepare: canPrepareApproval,
    canShow: canShowPreparedApproval,
    controlKey: actions.approvalControlKey,
    contextKey: actions.approvalContextKey,
  };
  const approvalControlWasInvalidated = approvalControlInvalidated(
    approvalControlState.current,
    nextApprovalControlState,
  );
  if (approvalControlWasInvalidated) reservationRequest.current += 1;
  currentApprovalGate.current = approvalGateKey;
  currentCanPrepareApproval.current = canPrepareApproval;
  currentApprovalContext.current = actions.approvalContextKey ?? '';
  useEffect(() => {
    if (approvalControlWasInvalidated) {
      setPreparedReservation(undefined);
      setPreparedReservationGate('');
      setPreparedReservationContext('');
      setReservationError('');
      setReservationBusy(false);
    }
    approvalControlState.current = nextApprovalControlState;
  }, [
    approvalGateKey,
    canPrepareApproval,
    canShowPreparedApproval,
    actions.approvalControlKey,
    actions.approvalContextKey,
  ]);
  const activeReservation =
    canShowPreparedApproval && !approvalControlWasInvalidated
      ? ((preparedReservationGate === approvalGateKey &&
        preparedReservationContext === (actions.approvalContextKey ?? '')
          ? preparedReservation
          : undefined) ??
        (canShowPreparedApproval && activityReservation?.preview ? activityReservation : undefined))
      : undefined;
  async function prepareActivityApproval() {
    if (working || !canPrepareApproval || !actions.prepareActivityApproval || reservationBusy)
      return;
    const request = ++reservationRequest.current;
    const gateKey = approvalGateKey;
    const contextKey = actions.approvalContextKey ?? '';
    setReservationBusy(true);
    setReservationError('');
    try {
      const reservation = await actions.prepareActivityApproval();
      if (
        request === reservationRequest.current &&
        gateKey === currentApprovalGate.current &&
        contextKey === currentApprovalContext.current &&
        currentCanPrepareApproval.current
      ) {
        setPreparedReservationGate(gateKey);
        setPreparedReservationContext(contextKey);
        setPreparedReservation(reservation);
      }
    } catch (error) {
      if (
        request === reservationRequest.current &&
        gateKey === currentApprovalGate.current &&
        contextKey === currentApprovalContext.current &&
        currentCanPrepareApproval.current
      )
        setReservationError(errorMessage(error));
    } finally {
      if (request === reservationRequest.current) setReservationBusy(false);
    }
  }
  const summaryContent = (
    <section className="workflow-output-summary" aria-label={summaryLabel || 'Output summary'}>
      {!discloseSummary && (summaryLabel || Object.keys(details).length > 0) && (
        <h3 className="workflow-output-label">{summaryLabel || 'Output summary'}</h3>
      )}
      <div
        ref={summaryRef}
        id={`workflow-submission-summary-${session.id}`}
        className={`workflow-submission-summary${!summaryExpanded ? ' is-collapsed' : ''}`}
      >
        <WorkflowArtifactContent text={submission?.summary ?? ''} sectionLabels />
      </div>
      {!discloseSummary && (summaryOverflows || summaryExpanded) && (
        <button
          type="button"
          className="workflow-summary-toggle"
          aria-controls={`workflow-submission-summary-${session.id}`}
          aria-expanded={summaryExpanded}
          onClick={() => setSummaryExpanded((value) => !value)}
        >
          {summaryExpanded ? 'Show less' : 'Show full summary'}
        </button>
      )}
    </section>
  );
  if (!flow) return null;
  const associatedWorkflowRunId = session.workflowRunId ?? flow.id;
  return (
    <section
      className={`workflow-run-interaction${inspecting ? ' is-inspecting' : ''}${recoveryNeeded ? ' needs-recovery' : ''}`}
      aria-label="Current step"
    >
      <header className="workflow-run-heading">
        <div className="workflow-activity-title">
          <small>{flow.status === 'completed' ? 'Latest step' : 'Current step'}</small>
          <h2>{node?.name ?? session.workflow?.name ?? 'Workflow step'}</h2>
        </div>
        <div className="workflow-state-labels">
          {showState && (
            <span role="status">
              <RunWord word={sessionRunWord(session)} />
            </span>
          )}
        </div>
      </header>
      {session.queueReason &&
        ['queued', 'ready', 'paused'].includes(session.status) &&
        (session.queueSetup ? (
          <WorkflowQueueSetup reason={session.queueReason} setup={session.queueSetup} />
        ) : (
          <p className="workflow-queue-reason">{session.queueReason}</p>
        ))}
      {(session.pendingQuestion || session.pending) && (
        <section className="workflow-interaction-slot" aria-label="Required interaction">
          {session.pendingQuestion && (
            <InputRequestForm
              request={session.pendingQuestion}
              disabled={working}
              shown={
                session.pendingQuestion.show === 'browser' &&
                actions.browser && (
                  <BrowserPane session={session} working={working} send={actions.browser} />
                )
              }
              onAnswer={
                actions.answerQuestion &&
                ((outcome, values) =>
                  actions.answerQuestion?.(session.pendingQuestion!.id, outcome, values))
              }
            />
          )}
          {session.pending && (
            <section className="workflow-required-interaction">
              <strong>Approval needed · {toolName(session.pending.tool)}</strong>
              <ProposedChange
                tool={session.pending.tool}
                args={session.pending.args as Record<string, unknown>}
                before={contentBefore(session.events, session.pending.id)}
              />
              {actions.decideTool && (
                <div className="workflow-tool-actions">
                  <button
                    className="primary"
                    disabled={working}
                    onClick={() => actions.decideTool?.(session.pending!.id, true)}
                  >
                    Allow once
                  </button>
                  {session.pending.rule && actions.allowAlwaysTool && (
                    <button
                      className="secondary"
                      disabled={working}
                      onClick={() => actions.allowAlwaysTool?.(session.pending!.id)}
                    >
                      Always allow · {session.pending.rule.label}
                    </button>
                  )}
                  <button
                    className="secondary"
                    disabled={working}
                    onClick={() => actions.decideTool?.(session.pending!.id, false)}
                  >
                    Deny
                  </button>
                </div>
              )}
              {session.pending.rule && (
                <small>
                  {session.pending.rule.label} · {approvalScopeLabel(session.pending.rule.scope)}
                </small>
              )}
            </section>
          )}
        </section>
      )}
      {hasBlockingState && (
        <WorkflowRecoveryNotice session={session} showError={!onRecovery}>
          {onRecovery && recoveryNeeded && (
            <button type="button" className="primary" onClick={onRecovery}>
              Open recovery
            </button>
          )}
        </WorkflowRecoveryNotice>
      )}
      {submission && (
        <div className="workflow-submission" aria-label="Activity output">
          {primaryDetail && (
            <div className="workflow-primary-detail">
              <strong>{workflowFieldLabel(primaryDetail.field!, primaryDetail.label)}</strong>
              <p>{details[primaryDetail.field!]}</p>
            </div>
          )}
          {!discloseSummary && summaryContent}
          {visibleDetailBindings.filter((binding) => binding !== primaryDetail).length > 0 && (
            <dl>
              {visibleDetailBindings
                .filter((binding) => binding !== primaryDetail)
                .map((binding) => (
                  <div key={binding.field}>
                    <dt>{workflowFieldLabel(binding.field!, binding.label)}</dt>
                    <dd>{details[binding.field!]}</dd>
                  </div>
                ))}
            </dl>
          )}
          {otherDetailEntries.length === 1 && !primaryDetail ? (
            <dl className="workflow-output-fields">
              {otherDetailEntries.map(([field, value]) => (
                <div key={field}>
                  <dt>{workflowFieldLabel(field)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      )}
      <SubmissionCollections
        key={session.id}
        sessionId={session.id}
        submission={submission}
        label={artifactBinding?.label}
        primaryArtifactId={submission?.primaryArtifactId}
        onInspectionChange={setInspecting}
        onStaleChange={setInspectionStale}
      />
      {discloseSummary && (
        <details className="workflow-supporting-summary workflow-output-disclosure">
          <summary>{summaryLabel || 'Analysis'}</summary>
          <div className="workflow-analysis-body">{summaryContent}</div>
        </details>
      )}
      {otherDetailEntries.length > 1 && (
        <details className="workflow-output-disclosure">
          <summary>Additional output</summary>
          <dl className="workflow-additional-output">
            {otherDetailEntries.map(([field, value]) => (
              <div key={field}>
                <dt>{workflowFieldLabel(field)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {onOpenWorkflowRun && hasRunPage && associatedWorkflowRunId && (
        <button
          type="button"
          className="workflow-run-link"
          onClick={() => onOpenWorkflowRun(associatedWorkflowRunId)}
        >
          View run <span aria-hidden="true">↗</span>
        </button>
      )}
      {deliveryNeedsAttention && (
        <p role="status" className="workflow-delivery-state">
          {flow.actionResult?.message ?? 'Delivery outcome needs attention.'}
          {onRecovery && recoveryNeeded && !hasBlockingState && (
            <button type="button" className="secondary" onClick={onRecovery}>
              Open recovery
            </button>
          )}
        </p>
      )}
      {workflowRunReadError && <p role="alert">{workflowRunReadError}</p>}
      {currentHumanRun && (
        <>
          <WorkflowRunComposition
            run={
              compositionOffset === undefined ||
              compositionOffset === currentHumanRun.compositionAttemptsOffset
                ? currentHumanRun
                : { ...currentHumanRun, compositions: [] }
            }
            selectedRunId={currentHumanRun.id}
            onOpenRun={onOpenWorkflowRun}
            onPage={setCompositionOffset}
            workflowLabel={workflowLabel}
            nodeLabel={(nodeId) =>
              session.workflow?.nodes?.find((item) => item.id === nodeId)?.name ?? 'Step'
            }
          />
          <WorkflowRunResultPanel
            run={currentHumanRun}
            canRead={canReadWorkflowResult}
            contextKey={workflowRunContextKey}
            loaded={workflowResult}
            busy={workflowResultBusy}
            error={workflowResultError}
            onRead={() => void readWorkflowResult()}
          />
        </>
      )}
      {flow.status === 'waiting_gate' && node && hasConfiguredHumanTask(node) && (
        <>
          {currentHumanRun?.humanTaskDueAt &&
            Date.parse(currentHumanRun.humanTaskDueAt) <= Date.now() && (
              <span role="status">Overdue · {formatDateTime(currentHumanRun.humanTaskDueAt)}</span>
            )}
          <WorkflowHumanTaskPanel
            node={node}
            values={
              humanTaskCanOperate && humanValuesContext === humanTaskDraftContextKey
                ? humanValues
                : {}
            }
            onValuesChange={(values) => {
              setHumanValues(values);
              setHumanValuesContext(humanTaskDraftContextKey);
            }}
            onMaterialChange={invalidateHumanMaterial}
            response={humanTaskCanOperate ? currentHumanResponse : undefined}
            evidence={currentHumanEvidence}
            review={
              humanTaskCanOperate && humanReviewContext === humanTaskContextKey
                ? humanReview
                : undefined
            }
            selectedOutcomeId={humanOutcomeContext === humanTaskContextKey ? humanOutcomeId : ''}
            onOutcomeChange={(id) => {
              humanMaterialGeneration.current += 1;
              setHumanOutcomeId(id);
              setHumanOutcomeContext(humanTaskContextKey);
              setHumanReview(undefined);
              setHumanReviewContext('');
            }}
            disabled={working || !humanTaskCanOperate || humanTaskBusy}
            onSubmit={() => void performHumanTask(submitConfiguredResponse)}
            onCaptureDocument={(file) =>
              void performHumanTask(async () => captureConfiguredDocument(file))
            }
            onReadEvidence={(id, name) =>
              void performHumanTask(async () => readConfiguredEvidence(id, name))
            }
            onPrepareOutcome={(id) =>
              void performHumanTask(async () => prepareConfiguredOutcome(id))
            }
            onDecide={() => void performHumanTask(decideConfiguredOutcome)}
          />
          {humanTaskError && <p role="alert">{humanTaskError}</p>}
        </>
      )}
      {!showFeedback &&
        (flow.status === 'waiting_gate' ||
          (flow.status === 'awaiting_continue' && (actions.continueRun || actions.rework))) && (
          <footer className="workflow-interaction-footer">
            {flow.status === 'waiting_gate' && (
              <>
                {!(node && hasConfiguredHumanTask(node)) && (
                  <>
                    {actions.requiresActivityReservation &&
                      !activeReservation &&
                      canPrepareApproval && (
                        <button
                          className="secondary"
                          disabled={working || reservationBusy}
                          onClick={() => void prepareActivityApproval()}
                        >
                          Review action
                        </button>
                      )}
                    {activeReservation?.preview && (
                      <div
                        className="workflow-approval-preview"
                        aria-label="Prepared activity approval"
                      >
                        <strong>Prepared action · {activeReservation.preview.activity}</strong>
                        {activeReservation.preview.resources?.model && (
                          <small>Model: {activeReservation.preview.resources.model}</small>
                        )}
                        <details>
                          <summary>Prepared values</summary>
                          <pre>
                            {JSON.stringify(
                              {
                                input: activeReservation.preview.input,
                                intent: activeReservation.preview.intent,
                                ...(activeReservation.preview.resources
                                  ? { resources: activeReservation.preview.resources }
                                  : {}),
                              },
                              null,
                              2,
                            )}
                          </pre>
                        </details>
                      </div>
                    )}
                    {actionError && <p role="alert">{actionError}</p>}
                    {reservationError && <p role="alert">{reservationError}</p>}
                    {approvalReady &&
                    actions.approveGate &&
                    (!actions.requiresActivityReservation || !!activeReservation) ? (
                      <button
                        className="primary"
                        disabled={working || feedbackBusy || reservationBusy}
                        onClick={() => actions.approveGate?.(activeReservation)}
                      >
                        {workflowDecisionLabel(node, 'approved')}
                      </button>
                    ) : actions.requiresActivityReservation &&
                      !activeReservation ? null : approvalMaterialRequired && !submission ? (
                      <p role="alert">
                        The files to review aren’t available. Refresh before you decide.
                      </p>
                    ) : (
                      <p role="alert">No supported approval outcome is configured.</p>
                    )}
                    {canRevise && actions.requestChanges && !showFeedback && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={working || feedbackBusy}
                        onClick={() => {
                          if (!working && !feedbackBusy) setShowFeedback(true);
                        }}
                      >
                        {workflowDecisionLabel(node, 'changes_requested')}
                      </button>
                    )}
                  </>
                )}
              </>
            )}
            {flow.status === 'awaiting_continue' && actions.continueRun && (
              <button className="primary" disabled={working} onClick={actions.continueRun}>
                Continue workflow
              </button>
            )}
            {flow.status === 'awaiting_continue' && actions.rework && (
              <button className="secondary" disabled={working} onClick={actions.rework}>
                Rework activity
              </button>
            )}
          </footer>
        )}
      {showFeedback && flow.status === 'waiting_gate' && canRevise && actions.requestChanges && (
        <form className="workflow-feedback" onSubmit={(event) => void submitFeedback(event)}>
          <label>
            <span>{workflowDecisionLabel(node, 'changes_requested')}</span>
            <textarea
              aria-label={workflowDecisionLabel(node, 'changes_requested')}
              value={feedbackValue}
              disabled={working || feedbackBusy}
              onChange={(event) => {
                setFeedback(event.target.value);
                setFeedbackDraftContext(feedbackContextKey);
              }}
            />
          </label>
          <div className="workflow-feedback-actions">
            <button
              type="submit"
              className="primary"
              disabled={working || feedbackBusy || !feedbackValue.trim()}
            >
              {feedbackBusy ? 'Sending…' : 'Send request'}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={feedbackBusy}
              onClick={() => {
                setFeedback('');
                setFeedbackError('');
                setShowFeedback(false);
              }}
            >
              Cancel
            </button>
          </div>
          {feedbackError && <p role="alert">{feedbackError}</p>}
        </form>
      )}
    </section>
  );
}

function workflowFailureMessage(session: Session) {
  if (session.assignment?.state === 'uncertain') return session.assignment.message;
  const failure = session.events
    .filter((event) => /failed|rejected|interrupted|placement_error/.test(event.type))
    .at(-1);
  return failure?.message ?? failure?.text;
}

/** A step that can't start until a runner is set up: the cause in plain words, and where to fix it. */
function WorkflowQueueSetup({
  reason,
  setup,
}: {
  reason: string;
  setup: NonNullable<Session['queueSetup']>;
}) {
  const [title, ...rest] = reason.split(/(?<=\.) /);
  return (
    <section className="workflow-queue-setup" role="status">
      <strong>{title.replace(/\.$/, '')}</strong>
      {rest.length > 0 && <p>{rest.join(' ')}</p>}
      <a className="primary" href="#/settings/environments">
        Set up {setup.runnerName ?? 'the runner'}
      </a>
    </section>
  );
}

export function WorkflowRecoveryNotice({
  session,
  children,
  showError = true,
}: {
  session: Session;
  children?: ReactNode;
  showError?: boolean;
}) {
  const uncertain = session.assignment?.state === 'uncertain';
  const message = workflowFailureMessage(session);
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  const step = nodes.find((node) => node.id === session.flow?.nodeId)?.name ?? 'The step';
  const title = uncertain
    ? 'The earlier work may still be running'
    : session.flow?.status === 'awaiting_submission'
      ? `${step} ended without handing in its result`
      : `${step} ${workflowStatusLabel(session.flow?.status ?? session.status).toLowerCase()}`;
  return (
    <section className="workflow-blocking-state" aria-label="Workflow recovery">
      <div className="workflow-recovery-reason">
        <strong role="status">{title}</strong>
        {showError && message && (
          <details>
            <summary>Recorded error</summary>
            <p>{message}</p>
          </details>
        )}
      </div>
      {children}
    </section>
  );
}

export function WorkflowActivityHistory({ session }: { session: Session }) {
  const history = workflowActivityHistory(session);
  if (history.length === 0) return null;
  return (
    <details className="workflow-activity-history">
      <summary>Activity history</summary>
      <ol>
        {history.map((item, index) => (
          <li key={`${item.nodeName}:${index}`}>
            <span className="workflow-history-name">{item.nodeName}</span>
            <span className="workflow-history-outcome">{item.outcome}</span>
            {item.at && <time dateTime={item.at}>{formatDateTime(item.at)}</time>}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** Plain names for the session events that carry text, shown in a run's recent activity. */
const activityLabels: Record<string, string> = {
  user: 'Message',
  assistant: 'Agent',
  assistant_interrupted: 'Agent stopped',
  message_queued: 'Message queued',
  message_removed: 'Message removed',
  context_checkpoint: 'Progress noted',
  context_compacted: 'Conversation shortened',
  completion_continued: 'Sent back to the agent',
  delegation_result: 'Delegated work finished',
  step_submitted: 'Step submitted',
  submission_rejected: 'Submission not accepted',
  workflow_action_waiting: 'Waiting',
  execution_interrupted: 'Interrupted',
  execution_preflight_failed: 'Couldn’t start',
  placement_error: 'Couldn’t find a runner',
  placement_uncertain: 'Runner not confirmed',
  identity_authority_revoked: 'Access withdrawn',
  terminal_lost: 'Terminal lost',
  ticket_run_failed: 'Ticket run failed',
  workflow_error: 'Workflow error',
  workflow_failed: 'Workflow failed',
  workflow_trigger_failed: 'Workflow didn’t start',
};

export function WorkflowRunDetails({
  session,
  working = false,
  onRefreshDiff,
}: {
  session: Session;
  working?: boolean;
  onRefreshDiff?: () => void;
}) {
  const flow = session.flow;
  const nodes = session.workflow?.nodes ?? session.workflow?.steps ?? [];
  const node = flow ? nodes.find((item) => item.id === flow.nodeId) : undefined;
  const { submission } = workflowRunOutput(session);
  const uncapturedPaths =
    submission?.artifacts.filter((artifact): artifact is string => typeof artifact === 'string') ??
    [];
  if (!flow) return null;
  return (
    <section className="workflow-run-details" aria-label="Run details">
      {node?.prompt && (
        <section>
          <h3>Step instructions</h3>
          <p>{node.prompt}</p>
        </section>
      )}
      {submission?.revision != null && <p>Saved version {submission.revision}</p>}
      {uncapturedPaths.length > 0 && (
        <section>
          <h3>Files that weren’t saved</h3>
          <p>The agent listed these files, but their contents weren’t saved with this run.</p>
          <ul>
            {uncapturedPaths.map((path, index) => (
              <li key={`${path}:${index}`}>
                <code>{path}</code>
              </li>
            ))}
          </ul>
        </section>
      )}
      {session.review && (
        <section className="workflow-live-changes" aria-label="Current working changes">
          <header>
            <strong>Current working changes</strong>
            <span>Still changing · not part of the submitted results</span>
          </header>
          {onRefreshDiff && (
            <button className="secondary" disabled={working} onClick={onRefreshDiff}>
              Refresh changes
            </button>
          )}
          <pre>
            {session.review.status || 'No changes yet'}
            {'\n'}
            {session.review.diff}
          </pre>
          {session.review.truncated && <p>Only part of the changes is shown.</p>}
          {session.checks.map((check, index) => (
            <details key={`${check.command}:${index}`}>
              <summary>
                {check.code === 0 ? 'Passed' : 'Failed'} · {check.command}
              </summary>
              <pre>{check.output}</pre>
            </details>
          ))}
        </section>
      )}
      {session.partial && (
        <details className="workflow-partial-output">
          <summary>Current response</summary>
          <pre>{session.partial}</pre>
        </details>
      )}
      {submission?.verification && (
        <section>
          <h3>Checks</h3>
          <p>
            Round {submission.verification.generation} · commit{' '}
            <code title={submission.verification.sourceCommit}>
              {submission.verification.sourceCommit.slice(0, 7)}
            </code>
          </p>
          {submission.verification.availability === 'unavailable' && (
            <p>The checks couldn’t run, so this only covers a read of the code.</p>
          )}
          {submission.verification.receipts.map((receipt) => (
            <details key={receipt.commandId}>
              <summary>
                {receipt.command} ·{' '}
                {receipt.code === 0
                  ? 'Passed'
                  : receipt.code == null
                    ? 'Result unknown'
                    : `Failed (exit ${receipt.code})`}
              </summary>
              {receipt.outputTruncated && <p>Only part of the output is shown.</p>}
              <pre>{receipt.output}</pre>
            </details>
          ))}
        </section>
      )}
      {submission?.investigation && (
        <section>
          <h3>Open questions</h3>
          {submission.investigation.questions.map((question, index) => (
            <div key={index}>
              <strong>{question.question}</strong>
              <p>
                {question.status === 'resolved' ? 'Answered' : 'Not answered yet'} ·{' '}
                {question.material ? 'Affects the result' : 'Doesn’t affect the result'} ·{' '}
                {question.internallyAnswerable ? 'Can be answered here' : 'Needs outside input'}
              </p>
              <p>{question.resolution || question.nextAction}</p>
              {question.evidence && (
                <>
                  <p>{question.evidence.establishes}</p>
                  <p>Not yet checked: {question.evidence.unverified}</p>
                </>
              )}
            </div>
          ))}
        </section>
      )}
      <section>
        <h3>Recent activity</h3>
        {session.events
          .filter((event) => event.message ?? event.summary ?? event.text)
          .slice(-20)
          .reverse()
          .map((event) => (
            <div key={event.seq}>
              <small>{activityLabels[event.type] ?? humanize(event.type)}</small>
              <p>{event.message ?? event.summary ?? event.text}</p>
            </div>
          ))}
      </section>
    </section>
  );
}
