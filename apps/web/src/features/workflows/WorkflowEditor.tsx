import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  GitBranch,
  Link2,
  MoreHorizontal,
  Plus,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  command,
  type RuntimeState,
  type WorkflowActivityBinding,
  type WorkflowActivityDescriptor,
  type WorkflowDefinition,
  type WorkflowJsonSchema,
  type WorkflowStep,
  type WorkflowWaitPredicate,
} from '../../shared/api/runtime';
import {
  activityBindingSelectionValue,
  activityBindingSourceIsAvailable,
  activityBindingSourceKey,
  activityEnumOptionIndex,
  activityEnumValueAt,
  activityJsonEditKey,
  activityPermissionEditor,
  activityPinIsStale,
  activitySchemaPathLabel,
  activitySourceOptionKey,
  changedActivityPin,
  declaredObjectPaths,
  parseActivityJsonEdit,
  parseRunInputSchemaEdit,
  parseWorkflowJsonEdit,
  replaceWorkflowBranchRevision,
} from './workflow-authoring';
import { ProfilePicker, profileRef } from '../library';
import { newId } from '../../shared/lib/browser';
import { Menu } from '../../shared/ui/Menu';
import {
  actionInputDefaults,
  blankWorkflow,
  canAddPresentationBinding,
  displayValue,
  fresh,
  fromWorkflow,
  kindLabels,
  layout,
  insertWorkflowStage,
  operationLabels,
  outcomesFor,
  reorderWorkflowStages,
  toWorkflow,
  validateWorkflow,
  type ActionOperation,
  type BoardSummary,
  type Condition,
  type ConditionOperator,
  type ConditionSource,
  type ConditionValueType,
  type GraphEdge,
  type GraphNode,
  type GraphWorkflow,
  type NodeKind,
  type PresentationBinding,
  type SessionMode,
} from './workflow-codec';
import { workflowsForProject, workflowSelectionOptions } from './workflow-runs';
import { WorkflowCanvas } from './WorkflowCanvas';
import { WorkflowStages } from './WorkflowStages';
import './workflow.css';
import './workflow-theme.css';
import { Select } from '../../shared/ui/Select';
import { reviewerChoices } from './reviewer-choices';
import { ListInput } from '../../shared/ui/ListInput';
import { NumberInput } from '../../shared/ui/NumberInput';
import { errorMessage } from '../../shared/lib/error';
import { humanize } from '../../shared/lib/humanize';
import { modelChoices, type ModelChoice } from '../../shared/lib/models';

const activityEffectLabels: Record<WorkflowActivityDescriptor['effect'], string> = {
  pure: 'Only works out a result',
  observation: 'Reads without changing anything',
  'durable-effect': 'Makes lasting changes',
};
const activityLocationLabels: Record<WorkflowActivityDescriptor['resources']['location'], string> =
  {
    daemon: 'Runs in Convoy',
    agent: 'Runs with an agent',
    runner: 'Runs on a runner',
    integration: 'Runs through an integration',
  };

const kindIcon: Record<NodeKind, typeof Zap> = {
  agent: Zap,
  check: Check,
  approval: ShieldCheck,
  action: Sparkles,
  branch: GitBranch,
  wait: MoreHorizontal,
  child: Link2,
  parallel: GitBranch,
  map: MoreHorizontal,
};

type WorkflowTemplate = 'team-delivery' | 'small-change' | 'bug-fix' | 'blank';
const legacyTicketWaitEvents = new Set([
  'ticket_message_received',
  'ticket_source_updated',
  'ticket_updated',
]);

function workflowSchemaPaths(
  schema: import('../../shared/api/runtime').WorkflowJsonSchema | undefined,
  prefix = '',
  depth = 0,
): string[] {
  if (!schema || depth > 4 || schema.type !== 'object') return [];
  return Object.entries(schema.properties ?? {})
    .flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return value.type === 'object'
        ? workflowSchemaPaths(value, path, depth + 1)
        : value.type === 'array'
          ? []
          : [path];
    })
    .slice(0, 128);
}

function workflowSchemaAtPath(
  schema: import('../../shared/api/runtime').WorkflowJsonSchema | undefined,
  path: string,
) {
  let current = schema;
  for (const part of path.split('.')) {
    if (!current || current.type !== 'object' || !Object.hasOwn(current.properties ?? {}, part))
      return undefined;
    current = current.properties?.[part];
  }
  return current;
}

function workflowUpstreamIds(workflow: GraphWorkflow, targetId: string) {
  const upstream = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of workflow.edges) {
      if (
        (edge.to === targetId || upstream.has(edge.to)) &&
        edge.from !== targetId &&
        !upstream.has(edge.from)
      ) {
        upstream.add(edge.from);
        changed = true;
      }
    }
  }
  return upstream;
}

/** What each template's agent steps ask, so a template runs without edits. */
const templatePrompts: Record<string, string> = {
  'Plan ticket':
    'Read the ticket and the code without changing anything. Write plan.md with the approach and the acceptance criteria, then submit.',
  'Implement ticket':
    'Implement the approved plan. Keep to the ticket’s scope, and don’t push, merge or deploy.',
  Diagnose:
    'Find the cause of the bug in the ticket. Reproduce it if you can, but don’t fix it yet. Submit what you found.',
  Fix: 'Fix the cause you found, with a test that fails without the fix. Don’t push, merge or deploy.',
  Implement: 'Make the change the ticket asks for. Keep it small, and don’t push, merge or deploy.',
};

function templateWorkflow(template: WorkflowTemplate): GraphWorkflow {
  if (template === 'blank') return blankWorkflow();
  const types: NodeKind[] =
    template === 'team-delivery'
      ? ['agent', 'approval', 'agent', 'check', 'approval']
      : template === 'bug-fix'
        ? ['agent', 'agent', 'check', 'approval']
        : ['agent', 'check', 'approval'];
  const names =
    template === 'team-delivery'
      ? ['Plan ticket', 'Approve plan', 'Implement ticket', 'Verify', 'Review changes']
      : template === 'bug-fix'
        ? ['Diagnose', 'Fix', 'Regression check', 'Review changes']
        : ['Implement', 'Verify', 'Review changes'];
  const nodes = types.map((type, index) => ({
    ...fresh(type, index),
    name: names[index],
    ...(templatePrompts[names[index]] ? { prompt: templatePrompts[names[index]] } : {}),
  }));
  if (template === 'team-delivery')
    nodes[0].artifact = { path: 'plan.md', headings: ['Approach', 'Acceptance criteria'] };
  const edges = nodes.slice(0, -1).map((node, index) => ({
    id: newId(),
    from: node.id,
    to: nodes[index + 1].id,
    outcome: outcomesFor(node)[0],
  }));
  const firstApproval = nodes.find((node) => node.type === 'approval');
  if (firstApproval && template === 'team-delivery')
    edges.push({
      id: newId(),
      from: firstApproval.id,
      to: nodes[0].id,
      outcome: 'changes_requested',
    });
  return fromWorkflow({
    id: newId(),
    name:
      template === 'team-delivery'
        ? 'Team delivery'
        : template === 'bug-fix'
          ? 'Bug fix'
          : 'Small change',
    version: 0,
    nodes,
    edges,
    entryNode: nodes[0].id,
    maxRevisions: 3,
  });
}

export function WorkflowEditor({
  state,
  initialWorkflowId,
  createNew = false,
  onWorkflowChange,
}: {
  state: RuntimeState;
  initialWorkflowId?: string;
  createNew?: boolean;
  onWorkflowChange?: (id: string) => void;
}) {
  const activeProjectId = state.activeContext?.projectId;
  const activeProject = state.projects.find((value) => value.id === activeProjectId);
  const activeContextKey = JSON.stringify({
    id: state.activeContext?.id,
    principal: state.activeContext?.principal,
    organizationId: state.activeContext?.organizationId,
    teamId: state.activeContext?.teamId,
    projectId: state.activeContext?.projectId,
    membershipRevision: state.activeContext?.membershipRevision,
    policyRevision: state.activeContext?.policyRevision,
  });
  const scopedDefinitions = activeProjectId ? workflowsForProject(state, activeProjectId) : [];
  const publishedById = new Map<string, WorkflowDefinition>();
  for (const workflow of scopedDefinitions) {
    const current = publishedById.get(workflow.id);
    const scopeRank = (value: WorkflowDefinition) => (value.projectId ? 3 : value.teamId ? 2 : 1);
    if (
      !current ||
      scopeRank(workflow) > scopeRank(current) ||
      (scopeRank(workflow) === scopeRank(current) &&
        (workflow.version ?? 0) > (current.version ?? 0))
    ) {
      publishedById.set(workflow.id, workflow);
    }
  }
  const published = [...publishedById.values()];
  const runtimeDefinitions = (state.runtimeDefinitions ?? []).filter(
    (d) => d.projectId === state.activeContext?.projectId,
  );
  const allDraftRecords = state.workflowDrafts ?? {};
  const draftRecords = Object.fromEntries(
    Object.entries(allDraftRecords).filter(([, record]) =>
      Boolean(
        activeProject &&
        (record.workflow.organizationId ?? 'personal') === activeProject.organizationId &&
        (!record.workflow.projectId || record.workflow.projectId === activeProject.id) &&
        (!record.workflow.teamId || record.workflow.teamId === activeProject.teamId),
      ),
    ),
  );
  const configuredPublished = published.find(
    (workflow) => workflow.id === (initialWorkflowId ?? state.defaultWorkflowId),
  ) as GraphWorkflow | undefined;
  const initialSource = createNew ? undefined : configuredPublished;
  const initialRecord = createNew
    ? undefined
    : draftRecords[initialWorkflowId ?? initialSource?.id ?? ''];
  const [draft, setDraft] = useState<GraphWorkflow>(() =>
    fromWorkflow(
      (initialRecord?.workflow as unknown as GraphWorkflow | undefined) ??
        initialSource ?? {
          ...templateWorkflow('blank'),
          organizationId: activeProject?.organizationId ?? state.activeContext?.organizationId,
          teamId: activeProject?.teamId,
          projectId: activeProject?.id,
        },
    ),
  );
  useEffect(() => {
    onWorkflowChange?.(draft.id);
  }, [draft.id, onWorkflowChange]);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const activeContextKeyRef = useRef(activeContextKey);
  activeContextKeyRef.current = activeContextKey;
  const authoringGeneration = useRef(0);
  const committedContextKey = useRef(activeContextKey);
  const activeProjectScope = {
    organizationId: activeProject?.organizationId ?? state.activeContext?.organizationId,
    teamId: activeProject?.teamId,
    projectId: activeProject?.id,
  };
  function workflowScope(workflow: GraphWorkflow) {
    const explicitlyScoped = Boolean(
      workflow.organizationId || workflow.teamId || workflow.projectId,
    );
    return {
      organizationId: workflow.organizationId ?? activeProjectScope.organizationId,
      ...(workflow.teamId || !explicitlyScoped
        ? { teamId: workflow.teamId ?? activeProjectScope.teamId }
        : {}),
      ...(workflow.projectId || !explicitlyScoped
        ? { projectId: workflow.projectId ?? activeProjectScope.projectId }
        : {}),
    };
  }
  function workflowScopeIsCurrent(workflow: GraphWorkflow) {
    const scope = workflowScope(workflow);
    return Boolean(
      activeProject &&
      scope.organizationId === activeProject.organizationId &&
      (!scope.teamId || scope.teamId === activeProject.teamId) &&
      (!scope.projectId || scope.projectId === activeProject.id),
    );
  }
  function currentProjectWorkflow(template: WorkflowTemplate) {
    return fromWorkflow({ ...templateWorkflow(template), ...activeProjectScope });
  }
  const [runInputSchemaText, setRunInputSchemaText] = useState(() =>
    JSON.stringify(
      draft.runInputSchema ?? {
        type: 'object',
        properties: {},
        required: [],
        additionalProperties: false,
      },
      null,
      2,
    ),
  );
  const [runInputSchemaError, setRunInputSchemaError] = useState<string | null>(null);
  const [resultSchemaText, setResultSchemaText] = useState(() =>
    JSON.stringify(draft.resultSchema ?? {}, null, 2),
  );
  const [resultSchemaError, setResultSchemaError] = useState<string | null>(null);
  const [terminalBindingsText, setTerminalBindingsText] = useState(() =>
    JSON.stringify(draft.resultBindingsByTerminal ?? {}, null, 2),
  );
  const [terminalBindingsError, setTerminalBindingsError] = useState<string | null>(null);
  const [activityJsonDrafts, setActivityJsonDrafts] = useState<Record<string, string>>({});
  const [activityJsonErrors, setActivityJsonErrors] = useState<Record<string, string>>({});
  const [compositionJsonDrafts, setCompositionJsonDrafts] = useState<Record<string, string>>({});
  const [compositionJsonErrors, setCompositionJsonErrors] = useState<Record<string, string>>({});
  const activeActivityJsonErrors = Object.entries(activityJsonErrors).filter(([key]) => {
    try {
      const [nodeId, activityId, revision] = JSON.parse(key) as [string, string, number, string];
      return draft.nodes.some(
        (node) =>
          node.id === nodeId &&
          node.activity?.id === activityId &&
          node.activity.revision === revision,
      );
    } catch {
      return false;
    }
  });
  const activeCompositionErrors = Object.entries(compositionJsonErrors).filter(([key]) => {
    const nodeId = key.split(':', 1)[0];
    return draft.nodes.some((node) => node.id === nodeId);
  });
  const invalidAuthoring = Boolean(
    runInputSchemaError ||
    resultSchemaError ||
    terminalBindingsError ||
    activeActivityJsonErrors.length ||
    activeCompositionErrors.length,
  );
  useEffect(() => {
    if (committedContextKey.current === activeContextKey) return;
    committedContextKey.current = activeContextKey;
    authoringGeneration.current += 1;
    const source = published.find((workflow) => workflow.id === state.defaultWorkflowId);
    const record = source ? draftRecords[source.id] : undefined;
    const sourceGraph = source as unknown as GraphWorkflow | undefined;
    const next = fromWorkflow(
      (record?.workflow as unknown as GraphWorkflow | undefined) ??
        sourceGraph ?? {
          ...templateWorkflow('blank'),
          ...activeProjectScope,
        },
    );
    setDraft(next);
    setSavedSnapshot(JSON.stringify(toWorkflow(next)));
    setRevision(record?.revision ?? 0);
    setPublishPending(Boolean(record) || !source);
    setRunInputSchemaText(
      JSON.stringify(
        next.runInputSchema ?? {
          type: 'object',
          properties: {},
          required: [],
          additionalProperties: false,
        },
        null,
        2,
      ),
    );
    setRunInputSchemaError(null);
    setResultSchemaText(JSON.stringify(next.resultSchema ?? {}, null, 2));
    setResultSchemaError(null);
    setTerminalBindingsText(JSON.stringify(next.resultBindingsByTerminal ?? {}, null, 2));
    setTerminalBindingsError(null);
    setActivityJsonDrafts({});
    setActivityJsonErrors({});
    setCompositionJsonDrafts({});
    setCompositionJsonErrors({});
    setSelectedId(null);
    setSelectedEdgeId(null);
    setMessageError(false);
    setMessage('');
  }, [activeContextKey]);
  useEffect(() => {
    setRunInputSchemaText(
      JSON.stringify(
        draft.runInputSchema ?? {
          type: 'object',
          properties: {},
          required: [],
          additionalProperties: false,
        },
        null,
        2,
      ),
    );
    setRunInputSchemaError(null);
    setResultSchemaText(JSON.stringify(draft.resultSchema ?? {}, null, 2));
    setResultSchemaError(null);
    setTerminalBindingsText(JSON.stringify(draft.resultBindingsByTerminal ?? {}, null, 2));
    setTerminalBindingsError(null);
  }, [draft.id]);
  const [revision, setRevision] = useState(initialRecord?.revision ?? 0);
  const [message, setMessage] = useState('');
  const [working, setWorking] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<{ from: string; outcome: string } | null>(null);
  const [view, setView] = useState<'stages' | 'graph'>(() =>
    draft.nodes.length ? 'stages' : 'graph',
  );
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [makeDefault, setMakeDefault] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [savedSnapshot, setSavedSnapshot] = useState(() => JSON.stringify(toWorkflow(draft)));
  const [autoSaving, setAutoSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'pending' | 'error'>('saved');
  const [publishPending, setPublishPending] = useState(
    () => Boolean(initialRecord) || !initialSource,
  );
  const selected = draft.nodes.find((node) => node.id === selectedId) ?? null;
  const selectedEdge = draft.edges.find((edge) => edge.id === selectedEdgeId) ?? null;
  const snapshot = JSON.stringify(toWorkflow(draft));
  const draftOptions = [
    ...published.map((workflow) => ({ id: workflow.id, label: workflow.name })),
    ...Object.entries(draftRecords)
      .filter(([id]) => !published.some((workflow) => workflow.id === id))
      .map(([id, value]) => ({ id, label: String(value.workflow?.name ?? 'Untitled') })),
  ];
  function patchNode(id: string, patch: Partial<GraphNode>) {
    const currentNode = draft.nodes.find((node) => node.id === id);
    if (
      Object.hasOwn(patch, 'activity') &&
      (currentNode?.activity?.id !== patch.activity?.id ||
        currentNode?.activity?.revision !== patch.activity?.revision)
    ) {
      const belongsToNode = (key: string) => {
        try {
          return (JSON.parse(key) as unknown[])[0] === id;
        } catch {
          return false;
        }
      };
      setActivityJsonDrafts((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => !belongsToNode(key))),
      );
      setActivityJsonErrors((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => !belongsToNode(key))),
      );
    }
    setDraft((current) => ({
      ...current,
      nodes: current.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
    }));
  }
  function patchHumanTask(
    id: string,
    humanTask: WorkflowStep['humanTask'],
    rename?: { from: string; to: string },
  ) {
    setDraft((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === id ? { ...node, humanTask, legacyHumanTask: undefined } : node,
      ),
      edges: rename
        ? current.edges.map((edge) =>
            edge.from === id && edge.outcome === rename.from
              ? { ...edge, outcome: rename.to }
              : edge,
          )
        : current.edges,
    }));
  }
  function patchInput(id: string, key: string, value: string) {
    const node = draft.nodes.find((item) => item.id === id);
    if (node) patchNode(id, { input: { ...(node.input ?? {}), [key]: value } });
  }
  function recordActivityJsonEdit(key: string, text: string, error?: string) {
    setActivityJsonDrafts((current) => ({ ...current, [key]: text }));
    setActivityJsonErrors((current) => {
      const next = { ...current };
      if (error) next[key] = error;
      else delete next[key];
      return next;
    });
  }
  function recordCompositionJsonEdit(key: string, text: string, error?: string) {
    setCompositionJsonDrafts((current) => ({ ...current, [key]: text }));
    setCompositionJsonErrors((current) => {
      const next = { ...current };
      if (error) next[key] = error;
      else delete next[key];
      return next;
    });
  }
  function clearActivityJsonEdit(key: string) {
    setActivityJsonDrafts((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setActivityJsonErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }
  function addNode(type: NodeKind) {
    const node = fresh(type, draft.nodes.length);
    setDraft((current) => {
      const source = selectedId ? current.nodes.find((item) => item.id === selectedId) : undefined;
      const next = { ...node, x: source ? source.x + 340 : node.x, y: source?.y ?? node.y };
      const outcome = source
        ? outcomesFor(source).find(
            (value) =>
              !current.edges.some((edge) => edge.from === source.id && edge.outcome === value),
          )
        : undefined;
      return {
        ...current,
        nodes: [...current.nodes, next],
        edges:
          source && outcome
            ? [...current.edges, { id: newId(), from: source.id, to: next.id, outcome }]
            : current.edges,
        entryNode: current.entryNode || next.id,
      };
    });
    setSelectedId(node.id);
    setSelectedEdgeId(null);
    setPaletteOpen(false);
  }
  function insertStage(afterId: string | null, type: NodeKind) {
    const node = fresh(type, draft.nodes.length);
    setDraft((current) => insertWorkflowStage(current, afterId, node));
    setSelectedId(node.id);
    setSelectedEdgeId(null);
  }
  function reorderStages(ids: string[]) {
    setDraft((current) => {
      const reordered = reorderWorkflowStages(current, ids);
      return {
        ...reordered,
        nodes: layout(reordered.nodes, reordered.edges, reordered.entryNode),
      };
    });
  }
  function removeNode(id: string) {
    setDraft((current) => {
      const nodes = current.nodes.filter((node) => node.id !== id);
      return {
        ...current,
        nodes,
        edges: current.edges.filter((edge) => edge.from !== id && edge.to !== id),
        entryNode: current.entryNode === id ? nodes[0]?.id : current.entryNode,
      };
    });
    setSelectedId(null);
    setSelectedEdgeId(null);
    setConnecting(null);
  }
  function beginConnection(from: string, outcome?: string) {
    setMessageError(false);
    const node = draft.nodes.find((item) => item.id === from) ?? fresh();
    const selectedOutcome =
      outcome ??
      outcomesFor(node).find(
        (value) => !draft.edges.some((edge) => edge.from === from && edge.outcome === value),
      ) ??
      outcomesFor(node)[0];
    setConnecting({ from, outcome: selectedOutcome });
    setSelectedId(null);
    setSelectedEdgeId(null);
    setMessage(`Choose the step that “${humanize(selectedOutcome)}” goes to.`);
  }
  function connect(to: string) {
    setMessageError(false);
    if (!connecting || connecting.from === to) {
      setConnecting(null);
      return;
    }
    if (
      draft.edges.some(
        (edge) => edge.from === connecting.from && edge.outcome === connecting.outcome,
      )
    ) {
      setMessage('That outcome already leads to a step. Change that link instead.');
      setConnecting(null);
      return;
    }
    setDraft((current) => ({
      ...current,
      edges: [
        ...current.edges,
        { id: newId(), from: connecting.from, to, outcome: connecting.outcome },
      ],
    }));
    setConnecting(null);
    setMessage('Route added.');
  }
  function updateEdge(id: string, patch: Partial<GraphEdge>) {
    setDraft((current) => ({
      ...current,
      edges: current.edges.map((edge) => (edge.id === id ? { ...edge, ...patch } : edge)),
    }));
  }
  function removeEdge(id: string) {
    setDraft((current) => ({ ...current, edges: current.edges.filter((edge) => edge.id !== id) }));
    setSelectedEdgeId(null);
  }
  function autoLayout() {
    setDraft((current) => ({
      ...current,
      nodes: layout(current.nodes, current.edges, current.entryNode),
    }));
  }
  const [fitRequest, setFitRequest] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [messageError, setMessageError] = useState(false);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedId(null);
        setSelectedEdgeId(null);
        setConnecting(null);
        setPaletteOpen(false);
        setSettingsOpen(false);
        setNewMenuOpen(false);
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  function fitGraph() {
    setFitRequest((value) => value + 1);
  }
  function load(id: string) {
    authoringGeneration.current += 1;
    setMessageError(false);
    const sourceId = id.replace(/^draft:/, '');
    const stored = draftRecords[sourceId];
    const source = stored?.workflow ?? published.find((workflow) => workflow.id === sourceId);
    if (source) {
      const next = fromWorkflow(source as unknown as GraphWorkflow);
      setDraft(next);
      setRunInputSchemaText(
        JSON.stringify(
          next.runInputSchema ?? {
            type: 'object',
            properties: {},
            required: [],
            additionalProperties: false,
          },
          null,
          2,
        ),
      );
      setRunInputSchemaError(null);
      setResultSchemaText(JSON.stringify(next.resultSchema ?? {}, null, 2));
      setResultSchemaError(null);
      setTerminalBindingsText(JSON.stringify(next.resultBindingsByTerminal ?? {}, null, 2));
      setTerminalBindingsError(null);
      setActivityJsonDrafts({});
      setActivityJsonErrors({});
      setCompositionJsonDrafts({});
      setCompositionJsonErrors({});
      setSavedSnapshot(JSON.stringify(toWorkflow(next)));
      setSaveStatus('saved');
      setRevision(stored?.revision ?? 0);
      setPublishPending(Boolean(stored));
      setSelectedId(null);
      setSelectedEdgeId(null);
      if (!next.nodes.length) setView('graph');
      setMessage('');
    }
  }
  function newWorkflow(template: WorkflowTemplate) {
    authoringGeneration.current += 1;
    setMessageError(false);
    const next = currentProjectWorkflow(template);
    setDraft(next);
    setRunInputSchemaText(
      JSON.stringify(
        { type: 'object', properties: {}, required: [], additionalProperties: false },
        null,
        2,
      ),
    );
    setRunInputSchemaError(null);
    setResultSchemaText(JSON.stringify(next.resultSchema ?? {}, null, 2));
    setResultSchemaError(null);
    setTerminalBindingsText(JSON.stringify(next.resultBindingsByTerminal ?? {}, null, 2));
    setTerminalBindingsError(null);
    setActivityJsonDrafts({});
    setActivityJsonErrors({});
    setCompositionJsonDrafts({});
    setCompositionJsonErrors({});
    setSavedSnapshot('');
    setSaveStatus('pending');
    setRevision(0);
    setPublishPending(true);
    setSelectedId(null);
    setSelectedEdgeId(null);
    setNewMenuOpen(false);
    setView(template === 'blank' ? 'graph' : 'stages');
    setMessage('New workflow draft.');
  }
  function copyToCurrentProject() {
    if (!activeProject || !workflowScopeIsCurrent(draft)) return;
    authoringGeneration.current += 1;
    const next = fromWorkflow({
      ...draft,
      id: newId(),
      version: 0,
      organizationId: activeProject.organizationId,
      teamId: activeProject.teamId,
      projectId: activeProject.id,
    });
    setDraft(next);
    setRunInputSchemaText(
      JSON.stringify(
        next.runInputSchema ?? {
          type: 'object',
          properties: {},
          required: [],
          additionalProperties: false,
        },
        null,
        2,
      ),
    );
    setRunInputSchemaError(null);
    setResultSchemaText(JSON.stringify(next.resultSchema ?? {}, null, 2));
    setResultSchemaError(null);
    setTerminalBindingsText(JSON.stringify(next.resultBindingsByTerminal ?? {}, null, 2));
    setTerminalBindingsError(null);
    setActivityJsonDrafts({});
    setActivityJsonErrors({});
    setCompositionJsonDrafts({});
    setCompositionJsonErrors({});
    setRevision(0);
    setSavedSnapshot('');
    setSaveStatus('pending');
    setPublishPending(true);
    setSelectedId(null);
    setSelectedEdgeId(null);
    setMoreMenuOpen(false);
    setMessageError(false);
    setMessage('Project copy draft.');
  }
  async function publish() {
    if (invalidAuthoring) {
      setMessageError(true);
      setMessage(
        runInputSchemaError ??
          activeActivityJsonErrors[0]?.[1] ??
          'Finish editing the invalid JSON value before saving.',
      );
      return;
    }
    const value = toWorkflow(draft);
    const errors = validateWorkflow(draft);
    if (errors.length) {
      setMessageError(true);
      setMessage(errors.join(' '));
      return;
    }
    const scope = workflowScope(draft);
    if (!workflowScopeIsCurrent(draft)) {
      setMessageError(true);
      setMessage('The active workflow context changed. Reload this definition before publishing.');
      return;
    }
    const contextKey = activeContextKey;
    const generation = authoringGeneration.current;
    const workflowId = draft.id;
    const capturedSnapshot = JSON.stringify(value);
    setWorking(true);
    setMessageError(false);
    setMessage('');
    try {
      await command('saveWorkflow', {
        workflow: value,
        ...scope,
        baseVersion: draft.version ?? 0,
        makeDefault,
      });
      if (
        activeContextKeyRef.current !== contextKey ||
        authoringGeneration.current !== generation ||
        draftRef.current.id !== workflowId ||
        JSON.stringify(toWorkflow(draftRef.current)) !== capturedSnapshot
      ) {
        return;
      }
      const next = { ...draft, version: (draft.version ?? 0) + 1 };
      setDraft(next);
      setSavedSnapshot(JSON.stringify(toWorkflow(next)));
      setSaveStatus('saved');
      setRevision(0);
      setPublishPending(false);
      setMessage('Changes applied.');
    } catch (error) {
      if (
        activeContextKeyRef.current !== contextKey ||
        authoringGeneration.current !== generation ||
        draftRef.current.id !== workflowId ||
        JSON.stringify(toWorkflow(draftRef.current)) !== capturedSnapshot
      ) {
        return;
      }
      setMessageError(true);
      setMessage(errorMessage(error));
    } finally {
      setWorking(false);
    }
  }

  useEffect(() => {
    if (snapshot === savedSnapshot || autoSaving || working || invalidAuthoring) return;
    const scope = workflowScope(draft);
    if (!workflowScopeIsCurrent(draft)) return;
    const contextKey = activeContextKey;
    const generation = authoringGeneration.current;
    const workflowId = draft.id;
    setPublishPending(true);
    setSaveStatus('pending');
    const timer = window.setTimeout(() => {
      const captured = snapshot;
      if (
        activeContextKeyRef.current !== contextKey ||
        authoringGeneration.current !== generation ||
        draftRef.current.id !== workflowId
      ) {
        return;
      }
      setAutoSaving(true);
      void command('saveWorkflowDraft', {
        workflow: toWorkflow(draft),
        ...scope,
        revision,
      })
        .then(() => {
          if (
            activeContextKeyRef.current !== contextKey ||
            authoringGeneration.current !== generation ||
            draftRef.current.id !== workflowId ||
            JSON.stringify(toWorkflow(draftRef.current)) !== captured
          ) {
            return;
          }
          setRevision((value) => value + 1);
          setSavedSnapshot(captured);
          setSaveStatus('saved');
        })
        .catch((error: unknown) => {
          if (
            activeContextKeyRef.current !== contextKey ||
            authoringGeneration.current !== generation ||
            draftRef.current.id !== workflowId ||
            JSON.stringify(toWorkflow(draftRef.current)) !== captured
          ) {
            return;
          }
          setSaveStatus('error');
          setMessageError(true);
          setMessage(errorMessage(error));
        })
        .finally(() => setAutoSaving(false));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    autoSaving,
    draft,
    invalidAuthoring,
    activeContextKey,
    makeDefault,
    revision,
    savedSnapshot,
    snapshot,
    working,
  ]);

  return (
    <section className="workflow-studio" aria-label="Workflow studio">
      <header className="workflow-studio-heading">
        <div className="workflow-selector">
          <Select
            aria-label="Select workflow or draft"
            value={draft.id}
            onChange={(event) => load(event.target.value)}
          >
            <option value={draft.id}>{draft.name || 'Untitled'}</option>
            {draftOptions
              .filter((option) => option.id !== draft.id)
              .map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
          </Select>
          <Menu
            label="New workflow"
            className="workflow-add-menu"
            trigger={<Plus size={17} aria-hidden="true" />}
            align="start"
            open={newMenuOpen}
            onOpenChange={(open) => {
              setNewMenuOpen(open);
              if (open) setMoreMenuOpen(false);
            }}
          >
            <button onClick={() => newWorkflow('team-delivery')}>Team delivery</button>
            <button onClick={() => newWorkflow('small-change')}>Small change</button>
            <button onClick={() => newWorkflow('bug-fix')}>Bug fix</button>
            <button onClick={() => newWorkflow('blank')}>Blank</button>
          </Menu>
        </div>
        <div className="workflow-mode" role="group" aria-label="Editor view">
          {(['stages', 'graph'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              className={view === mode ? 'selected' : ''}
              onClick={() => {
                setView(mode);
                setSelectedEdgeId(null);
                setConnecting(null);
              }}
            >
              {mode === 'stages' ? 'Stages' : 'Graph'}
            </button>
          ))}
        </div>
        {saveStatus !== 'saved' && (
          <span className={`workflow-save-state ${saveStatus}`}>
            {saveStatus === 'error' ? 'Not saved' : 'Saving…'}
          </span>
        )}
        <div className="workflow-toolbar">
          <Menu
            label="Workflow options"
            className="workflow-more-menu"
            trigger={<MoreHorizontal size={18} aria-hidden="true" />}
            open={moreMenuOpen}
            onOpenChange={(open) => {
              setMoreMenuOpen(open);
              if (open) setNewMenuOpen(false);
            }}
          >
            {activeProject &&
              !draft.projectId &&
              (draft.organizationId ?? 'personal') === activeProject.organizationId &&
              (!draft.teamId || draft.teamId === activeProject.teamId) && (
                <button onClick={copyToCurrentProject}>Copy to this project</button>
              )}
            <button
              aria-expanded={settingsOpen}
              onClick={() => {
                setSettingsOpen((value) => !value);
              }}
            >
              <Settings2 size={14} /> Settings
            </button>
            {view === 'stages' && (
              <button
                onClick={() => {
                  setReordering((value) => !value);
                }}
              >
                {reordering ? 'Done reordering' : 'Reorder'}
              </button>
            )}
            {view === 'graph' && (
              <>
                <button
                  onClick={() => {
                    autoLayout();
                  }}
                >
                  Layout
                </button>
                <button
                  onClick={() => {
                    fitGraph();
                  }}
                >
                  Fit graph
                </button>
              </>
            )}
          </Menu>
          <button
            className="primary"
            disabled={
              !publishPending ||
              working ||
              autoSaving ||
              !workflowScopeIsCurrent(draft) ||
              invalidAuthoring ||
              snapshot !== savedSnapshot
            }
            onClick={() => void publish()}
          >
            {working ? 'Saving…' : 'Apply changes'}
          </button>
        </div>
      </header>
      {settingsOpen && (
        <div className="workflow-definition-settings">
          <label>
            Name
            <input
              value={draft.name}
              onChange={(event) =>
                setDraft((current) => ({ ...current, name: event.target.value }))
              }
            />
          </label>
          <label>
            Check environment
            <Select
              value={
                draft.runtime === null
                  ? 'disabled'
                  : draft.runtime
                    ? `${draft.runtime.id}@${draft.runtime.version}`
                    : ''
              }
              onChange={(event) => {
                const selected = runtimeDefinitions.find(
                  (d) => `${d.id}@${d.version}` === event.target.value,
                );
                setDraft((current) => ({
                  ...current,
                  runtime:
                    event.target.value === 'disabled'
                      ? null
                      : selected
                        ? { id: selected.id, version: selected.version, required: false }
                        : undefined,
                }));
              }}
            >
              <option value="">Project default</option>
              <option value="disabled">Disabled</option>
              {runtimeDefinitions.map((d) => (
                <option key={`${d.projectId}:${d.id}@${d.version}`} value={`${d.id}@${d.version}`}>
                  {d.name} · v{d.version}
                </option>
              ))}
            </Select>
          </label>
          {draft.runtime && (
            <label className="default-check">
              <input
                type="checkbox"
                checked={draft.runtime.required}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    runtime: current.runtime
                      ? { ...current.runtime, required: event.target.checked }
                      : current.runtime,
                  }))
                }
              />
              Don’t run without this check environment
            </label>
          )}
          <label>
            What agents can do
            <ProfilePicker
              state={state}
              value={
                draft.capabilityProfile
                  ? `${draft.capabilityProfile.id}@${draft.capabilityProfile.version}`
                  : ''
              }
              emptyLabel="Project default"
              onChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  capabilityProfile: profileRef(state, value) ?? undefined,
                }))
              }
            />
          </label>
          <label>
            Run input fields (JSON)
            <textarea
              aria-label="Run input fields (JSON)"
              value={runInputSchemaText}
              rows={5}
              onChange={(event) => {
                setRunInputSchemaText(event.target.value);
                const result = parseRunInputSchemaEdit(event.target.value);
                if ('error' in result) {
                  setRunInputSchemaError(result.error);
                  return;
                }
                setRunInputSchemaError(null);
                setDraft((current) => ({
                  ...current,
                  runInputSchema: result.value as WorkflowJsonSchema,
                }));
              }}
            />
            {runInputSchemaError && (
              <span className="workflow-validation-error" role="alert">
                {runInputSchemaError}
              </span>
            )}
          </label>
          <details>
            <summary>Workflow results</summary>
            <label>
              Result fields (JSON)
              <textarea
                aria-label="Result fields (JSON)"
                value={resultSchemaText}
                rows={5}
                aria-invalid={Boolean(resultSchemaError)}
                onChange={(event) => {
                  setResultSchemaText(event.target.value);
                  if (!event.target.value.trim()) {
                    setResultSchemaError(null);
                    setDraft((current) => ({ ...current, resultSchema: undefined }));
                    return;
                  }
                  const result = parseRunInputSchemaEdit(event.target.value);
                  if ('error' in result) {
                    setResultSchemaError(result.error);
                    return;
                  }
                  setResultSchemaError(null);
                  setDraft((current) => ({
                    ...current,
                    resultSchema: result.value as WorkflowJsonSchema,
                  }));
                }}
              />
              {resultSchemaError && (
                <span className="workflow-validation-error" role="alert">
                  {resultSchemaError}
                </span>
              )}
            </label>
            <label>
              Results from each final step
              <textarea
                aria-label="Results from each final step"
                value={terminalBindingsText}
                rows={5}
                aria-invalid={Boolean(terminalBindingsError)}
                onChange={(event) => {
                  setTerminalBindingsText(event.target.value);
                  const result = parseWorkflowJsonEdit(event.target.value);
                  if (
                    'error' in result ||
                    !result.value ||
                    typeof result.value !== 'object' ||
                    Array.isArray(result.value)
                  ) {
                    setTerminalBindingsError(
                      'Enter the results from each final step as a JSON object.',
                    );
                    return;
                  }
                  setTerminalBindingsError(null);
                  setDraft((current) => ({
                    ...current,
                    resultBindingsByTerminal:
                      result.value as GraphWorkflow['resultBindingsByTerminal'],
                  }));
                }}
              />
              {terminalBindingsError && (
                <span className="workflow-validation-error" role="alert">
                  {terminalBindingsError}
                </span>
              )}
            </label>
          </details>
          <label>
            First step
            <Select
              value={draft.entryNode ?? ''}
              onChange={(event) =>
                setDraft((current) => ({ ...current, entryNode: event.target.value }))
              }
            >
              <option value="">Choose the first step</option>
              {draft.nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.name || 'Untitled'}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Most rounds of changes
            <NumberInput
              min={0}
              max={20}
              value={draft.maxRevisions}
              onChange={(maxRevisions) => setDraft((current) => ({ ...current, maxRevisions }))}
            />
          </label>
          <label className="default-check">
            <input
              type="checkbox"
              checked={makeDefault}
              onChange={(event) => {
                setMakeDefault(event.target.checked);
                setPublishPending(true);
              }}
            />
            Use as default
          </label>
        </div>
      )}
      {view === 'stages' ? (
        <>
          <div className={`workflow-stage-shell ${selected ? 'has-inspector' : ''}`}>
            <WorkflowStages
              workflow={draft}
              selectedId={selectedId}
              reordering={reordering}
              onSelect={(id) => {
                setSelectedId(id);
                setSelectedEdgeId(null);
              }}
              onInsert={insertStage}
              onReorder={reorderStages}
            />
            {selected && (
              <NodeInspector
                key={selected.id}
                node={selected}
                workflow={draft}
                state={state}
                boards={state.boards}
                onPatch={patchNode}
                onPatchHumanTask={patchHumanTask}
                onPatchInput={patchInput}
                activityJsonDrafts={activityJsonDrafts}
                activityJsonErrors={activityJsonErrors}
                onActivityJsonEdit={recordActivityJsonEdit}
                onClearActivityJsonEdit={clearActivityJsonEdit}
                compositionJsonDrafts={compositionJsonDrafts}
                compositionJsonErrors={compositionJsonErrors}
                onCompositionJsonEdit={recordCompositionJsonEdit}
                onConnect={beginConnection}
                onDelete={removeNode}
                onClose={() => setSelectedId(null)}
              />
            )}
          </div>
        </>
      ) : (
        <>
          <div
            className={`workflow-canvas-shell ${selected || selectedEdge ? 'has-inspector' : ''}`}
          >
            <Select
              className="mobile-node-picker"
              aria-label={connecting ? 'Choose the next step' : 'Choose a step to edit'}
              value={selectedId ?? ''}
              onChange={(event) => {
                if (connecting) {
                  connect(event.target.value);
                  return;
                }
                const node = draft.nodes.find((item) => item.id === event.target.value);
                setSelectedId(node?.id ?? null);
                setSelectedEdgeId(null);
                setConnecting(null);
                if (node) {
                  setZoom(0.85);
                  setPan({ x: 24 - node.x * 0.85, y: 120 - node.y * 0.85 });
                }
              }}
            >
              <option value="">{connecting ? 'Choose the next step…' : 'Edit a step…'}</option>
              {draft.nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.name}
                </option>
              ))}
            </Select>
            <div className={`node-palette ${paletteOpen ? 'open' : 'closed'}`}>
              <button
                className="palette-toggle"
                aria-expanded={paletteOpen}
                onClick={() => setPaletteOpen((value) => !value)}
              >
                <Plus size={16} />
                <span>Add</span>
                <ChevronDown size={13} />
              </button>
              {paletteOpen &&
                (Object.keys(kindLabels) as NodeKind[]).map((type) => {
                  const Icon = kindIcon[type];
                  return (
                    <button
                      className="palette-node"
                      key={type}
                      title={`Add ${kindLabels[type]}`}
                      onClick={() => addNode(type)}
                    >
                      <Icon size={16} />
                      <span>{kindLabels[type]}</span>
                    </button>
                  );
                })}
            </div>
            <WorkflowCanvas
              graph={draft}
              selectedId={selectedId}
              selectedEdgeId={selectedEdgeId}
              connecting={connecting}
              zoom={zoom}
              pan={pan}
              fitRequest={fitRequest}
              onZoom={(value) => setZoom(Math.max(0.05, Math.min(1.75, value)))}
              onPan={setPan}
              onNode={(id) =>
                connecting ? connect(id) : (setSelectedId(id), setSelectedEdgeId(null))
              }
              onEdge={(id) => {
                setSelectedEdgeId(id);
                setSelectedId(null);
              }}
              onBeginConnection={beginConnection}
              onMoveNode={(id, x, y) => patchNode(id, { x, y })}
            />
            {(selected || selectedEdge) && (
              <button
                className="inspector-backdrop"
                aria-label="Close settings"
                onClick={() => {
                  setSelectedId(null);
                  setSelectedEdgeId(null);
                }}
              />
            )}
            {selected && (
              <NodeInspector
                key={selected.id}
                node={selected}
                workflow={draft}
                state={state}
                boards={state.boards}
                onPatch={patchNode}
                onPatchHumanTask={patchHumanTask}
                onPatchInput={patchInput}
                activityJsonDrafts={activityJsonDrafts}
                activityJsonErrors={activityJsonErrors}
                onActivityJsonEdit={recordActivityJsonEdit}
                onClearActivityJsonEdit={clearActivityJsonEdit}
                compositionJsonDrafts={compositionJsonDrafts}
                compositionJsonErrors={compositionJsonErrors}
                onCompositionJsonEdit={recordCompositionJsonEdit}
                onConnect={beginConnection}
                onDelete={removeNode}
                onClose={() => setSelectedId(null)}
              />
            )}
            {selectedEdge && (
              <EdgeInspector
                key={selectedEdge.id}
                edge={selectedEdge}
                graph={draft}
                onPatch={updateEdge}
                onDelete={removeEdge}
                onClose={() => setSelectedEdgeId(null)}
              />
            )}
          </div>
        </>
      )}
      {message && (
        <p
          className={`workflow-message ${messageError ? 'is-error' : ''}`}
          role={messageError ? 'alert' : 'status'}
        >
          {message}
        </p>
      )}
    </section>
  );
}

function InspectorPanel({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const change = () => setMobile(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (!mobile) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('button, input, select, textarea')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [mobile]);
  return (
    <aside
      ref={panel}
      className="node-inspector"
      role={mobile ? 'dialog' : undefined}
      aria-modal={mobile || undefined}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
        if (!mobile || event.key !== 'Tab') return;
        const items = [
          ...(panel.current?.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]',
          ) ?? []),
        ].filter((item) => item.getClientRects().length);
        const first = items[0],
          last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      {children}
    </aside>
  );
}

function NodeInspector({
  node,
  workflow,
  state,
  boards,
  onPatch,
  onPatchHumanTask,
  onPatchInput,
  activityJsonDrafts,
  activityJsonErrors,
  onActivityJsonEdit,
  onClearActivityJsonEdit,
  compositionJsonDrafts,
  compositionJsonErrors,
  onCompositionJsonEdit,
  onConnect,
  onDelete,
  onClose,
}: {
  node: GraphNode;
  workflow: GraphWorkflow;
  state: RuntimeState;
  boards: BoardSummary[];
  onPatch: (id: string, patch: Partial<GraphNode>) => void;
  onPatchHumanTask: (
    id: string,
    task: WorkflowStep['humanTask'],
    rename?: { from: string; to: string },
  ) => void;
  onPatchInput: (id: string, key: string, value: string) => void;
  activityJsonDrafts: Record<string, string>;
  activityJsonErrors: Record<string, string>;
  onActivityJsonEdit: (key: string, text: string, error?: string) => void;
  onClearActivityJsonEdit: (key: string) => void;
  compositionJsonDrafts: Record<string, string>;
  compositionJsonErrors: Record<string, string>;
  onCompositionJsonEdit: (key: string, text: string, error?: string) => void;
  onConnect: (id: string, outcome?: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const headings = node.artifact?.headings.join('\n') ?? '';
  const reviewerIds = node.humanTask?.reviewerPolicy?.userIds ?? [];
  const reviewers = reviewerChoices(
    state.projectMembers ?? [],
    state.activeContext?.projectId,
    reviewerIds,
  );
  const humanTask = node.humanTask ?? {
    outcomes: [
      {
        id: 'approved',
        label: node.decisionLabels?.approved ?? 'Approve',
        effect: 'approve_activity' as const,
      },
      {
        id: 'changes_requested',
        label: node.decisionLabels?.changes_requested ?? 'Request changes',
      },
    ],
  };
  const patchTask = (
    next: NonNullable<WorkflowStep['humanTask']>,
    rename?: { from: string; to: string },
  ) => onPatchHumanTask(node.id, next, rename);
  const patchArtifact = (path: string, nextHeadings: string) =>
    onPatch(node.id, {
      artifact: path || nextHeadings ? { path, headings: nextHeadings.split('\n') } : undefined,
    });
  const patchPresentationBindings = (bindings: PresentationBinding[]) =>
    onPatch(node.id, { presentationBindings: bindings.length ? bindings : undefined });
  const presentationBindings = node.presentationBindings ?? [];
  const declaredDetailFields = [
    ...new Set(Object.values(node.submissionRequirements ?? {}).flatMap((rule) => rule.fields)),
  ];
  const usedDetailFields = new Set(
    presentationBindings
      .filter((binding) => binding.source === 'detail')
      .map((binding) => binding.field),
  );
  const availableDetailFields = declaredDetailFields.filter(
    (field) => !usedDetailFields.has(field),
  );
  const workflowEvents = state.workflowEventDescriptors ?? [];
  const currentWait = node.waitFor;
  const selectedWaitEvent =
    workflowEvents.find(
      (event) => event.id === currentWait?.event && event.revision === currentWait.eventRevision,
    ) ?? workflowEvents.find((event) => event.aliases.includes(currentWait?.event ?? ''));
  const eventOptions = [...workflowEvents].sort(
    (left, right) => left.id.localeCompare(right.id) || right.revision - left.revision,
  );
  const waitUpstreamIds = workflowUpstreamIds(workflow, node.id);
  const waitCorrelationSources = [
    { value: 'activeTicketId', label: 'This run’s ticket', type: 'ticket-id', values: undefined },
    ...(workflow.runInputSchema
      ? workflowSchemaPaths(workflow.runInputSchema).flatMap((path) => {
          const schema = workflowSchemaAtPath(workflow.runInputSchema, path);
          return schema
            ? [
                {
                  value: `runInput.${path}`,
                  label: `Run input · ${path}`,
                  type: schema.type,
                  values: schema.enum,
                },
              ]
            : [];
        })
      : []),
    ...workflow.nodes.flatMap((source) => {
      if (!waitUpstreamIds.has(source.id)) return [];
      const activity =
        source.type === 'action' && source.activity
          ? state.workflowActivities?.find(
              (item) =>
                item.ref.id === source.activity?.id &&
                item.ref.revision === source.activity.revision,
            )
          : undefined;
      const schema = activity?.outputSchema ?? source.outputSchema;
      return workflowSchemaPaths(schema).flatMap((path) => {
        const output = workflowSchemaAtPath(schema, path);
        return output
          ? [
              {
                value: `output.${source.id}.${path}`,
                label: `${source.name} · ${path}`,
                type: output.type,
                values: output.enum,
              },
            ]
          : [];
      });
    }),
  ].slice(0, 256);
  const selectedCorrelationField = selectedWaitEvent?.payload.find(
    (field) => field.path === currentWait?.correlation?.key,
  );
  const compatibleCorrelationSources = waitCorrelationSources.filter((source) => {
    if (!selectedCorrelationField) return true;
    if (source.type === 'ticket-id')
      return ['string', 'number'].includes(selectedCorrelationField.type);
    const sourceType = source.type === 'enum' ? 'string' : source.type;
    const targetType =
      selectedCorrelationField.type === 'enum' ? 'string' : selectedCorrelationField.type;
    if (!(sourceType === targetType || (sourceType === 'integer' && targetType === 'number')))
      return false;
    return (
      selectedCorrelationField.type !== 'enum' ||
      (source.type === 'enum' &&
        (source.values ?? []).every((value) => selectedCorrelationField.values?.includes(value)))
    );
  });
  function patchWait(waitFor: NonNullable<GraphNode['waitFor']>) {
    onPatch(node.id, { waitFor });
  }
  function selectWaitEvent(value: string) {
    const descriptor = eventOptions.find((event) => `${event.id}@${event.revision}` === value);
    if (descriptor) {
      patchWait({
        ...currentWait,
        event: descriptor.id,
        eventRevision: descriptor.revision,
        scope: descriptor.tenantScope,
        resourceRef: undefined,
        correlation: undefined,
        if: undefined,
        ticketSource: undefined,
        relationKind: undefined,
        status: undefined,
      });
      return;
    }
    if (legacyTicketWaitEvents.has(value)) {
      patchWait({
        ...currentWait,
        event: value,
        eventRevision: undefined,
        scope: undefined,
        resourceRef: undefined,
        correlation: undefined,
        if: undefined,
        ticketSource: currentWait?.ticketSource ?? 'active_ticket',
      });
    }
  }
  const addPresentationBinding = () => {
    if (presentationBindings.length >= 12) return;
    if (!presentationBindings.some((binding) => binding.source === 'summary'))
      patchPresentationBindings([...presentationBindings, { source: 'summary' }]);
    else if (availableDetailFields.length)
      patchPresentationBindings([
        ...presentationBindings,
        { source: 'detail', field: availableDetailFields[0] },
      ]);
    else if (!presentationBindings.some((binding) => binding.source === 'artifact'))
      patchPresentationBindings([...presentationBindings, { source: 'artifact' }]);
  };
  return (
    <InspectorPanel label="Step settings" onClose={onClose}>
      <div className="inspector-heading">
        <div>
          <span className="inspector-kicker">Step</span>
          <strong>{kindLabels[node.type]}</strong>
        </div>
        <button className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <label>
        Title
        <input
          value={node.name}
          onChange={(event) => onPatch(node.id, { name: event.target.value })}
        />
      </label>
      {['agent', 'approval', 'check'].includes(node.type) && (
        <label>
          {node.type === 'agent' ? 'Agent instructions' : 'Instructions'}
          <textarea
            rows={5}
            value={node.prompt}
            onChange={(event) => onPatch(node.id, { prompt: event.target.value })}
          />
        </label>
      )}
      {node.type === 'agent' && (
        <details className="agent-settings">
          <summary>Agent settings</summary>
          <label>
            Model
            <Select
              value={node.model ?? ''}
              onChange={(event) => onPatch(node.id, { model: event.target.value || undefined })}
            >
              <option value="">Default model</option>
              {modelChoices(state).map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Chat
            <Select
              value={node.session?.mode ?? 'continue'}
              onChange={(event) =>
                onPatch(node.id, {
                  session: { ...(node.session ?? {}), mode: event.target.value as SessionMode },
                })
              }
            >
              <option value="continue">Continue the current chat</option>
              <option value="new">Start a new named chat</option>
              <option value="reuse">Pick up a named chat</option>
            </Select>
          </label>
          {node.session?.mode === 'new' && (
            <label>
              New chat name
              <input
                value={node.session.name ?? ''}
                onChange={(event) =>
                  onPatch(node.id, {
                    session: {
                      ...(node.session ?? { mode: 'new' }),
                      mode: 'new',
                      name: event.target.value,
                    },
                  })
                }
              />
            </label>
          )}
          {node.session?.mode === 'reuse' && (
            <label>
              Chat name
              <input
                value={node.session.target ?? ''}
                onChange={(event) =>
                  onPatch(node.id, {
                    session: {
                      ...(node.session ?? { mode: 'reuse' }),
                      mode: 'reuse',
                      target: event.target.value,
                    },
                  })
                }
              />
            </label>
          )}
          <label>
            Tool permissions
            <Select
              value={node.permissions ?? 'read-write'}
              onChange={(event) => onPatch(node.id, { permissions: event.target.value })}
            >
              <option value="none">None</option>
              <option value="read">Read only</option>
              <option value="read-write">Read and write</option>
              <option value="full">Read, write and shell</option>
            </Select>
          </label>
          <label>
            Reasoning effort
            <Select
              value={node.reasoningEffort ?? ''}
              onChange={(event) =>
                onPatch(node.id, {
                  reasoningEffort: (event.target.value ||
                    undefined) as GraphNode['reasoningEffort'],
                })
              }
            >
              <option value="">Provider default</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </Select>
          </label>
          <label>
            Rounds saved for wrapping up
            <NumberInput
              min={0}
              max={Math.max(0, (node.maxRounds ?? 12) - 1)}
              value={node.finalizationRounds ?? 0}
              onChange={(finalizationRounds) => onPatch(node.id, { finalizationRounds })}
            />
          </label>
          <details>
            <summary>What each outcome must include</summary>
            {Object.entries(node.submissionRequirements ?? {}).map(([outcome, rule]) => (
              <div key={outcome}>
                <strong>{outcome}</strong>
                <label>
                  Required fields
                  <ListInput
                    value={rule.fields}
                    onChange={(fields) =>
                      onPatch(node.id, {
                        submissionRequirements: {
                          ...node.submissionRequirements,
                          [outcome]: { ...rule, fields },
                        },
                      })
                    }
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={rule.requireInvestigationAssessment ?? false}
                    onChange={(event) =>
                      onPatch(node.id, {
                        submissionRequirements: {
                          ...node.submissionRequirements,
                          [outcome]: {
                            ...rule,
                            requireInvestigationAssessment: event.target.checked,
                            ...(!event.target.checked ? { requireClaimEvidence: false } : {}),
                          },
                        },
                      })
                    }
                  />
                  Block unresolved material internal questions
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={rule.requireClaimEvidence ?? false}
                    onChange={(event) =>
                      onPatch(node.id, {
                        submissionRequirements: {
                          ...node.submissionRequirements,
                          [outcome]: {
                            ...rule,
                            requireClaimEvidence: event.target.checked,
                            ...(event.target.checked
                              ? { requireInvestigationAssessment: true }
                              : {}),
                          },
                        },
                      })
                    }
                  />
                  Require evidence and limits for resolved claims
                </label>
                <label>
                  Minimum source references
                  <NumberInput
                    min={0}
                    max={8}
                    value={rule.minReferences}
                    onChange={(minReferences) =>
                      onPatch(node.id, {
                        submissionRequirements: {
                          ...node.submissionRequirements,
                          [outcome]: { ...rule, minReferences },
                        },
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...node.submissionRequirements };
                    delete next[outcome];
                    onPatch(node.id, {
                      submissionRequirements: Object.keys(next).length ? next : undefined,
                    });
                  }}
                >
                  Remove {outcome}
                </button>
              </div>
            ))}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const outcome = String(new FormData(form).get('outcome') ?? '').trim();
                if (outcome && !Object.hasOwn(node.submissionRequirements ?? {}, outcome)) {
                  onPatch(node.id, {
                    submissionRequirements: {
                      ...node.submissionRequirements,
                      [outcome]: { fields: [], minReferences: 0 },
                    },
                  });
                  form.reset();
                }
              }}
            >
              <label>
                Outcome
                <input name="outcome" pattern="[a-zA-Z][a-zA-Z0-9_-]{0,63}" required />
              </label>
              <button type="submit">Add requirements</button>
            </form>
          </details>
          <label>
            Required summary headings
            <ListInput
              value={node.summaryHeadings ?? []}
              onChange={(summaryHeadings) => onPatch(node.id, { summaryHeadings })}
            />
          </label>
          <div className="inspector-two">
            <label>
              Max rounds
              <NumberInput
                min={1}
                max={100}
                value={node.maxRounds ?? 12}
                onChange={(maxRounds) => onPatch(node.id, { maxRounds })}
              />
            </label>
            <label>
              Time limit (minutes)
              <NumberInput
                min={1}
                max={720}
                value={Math.round((node.executionTimeoutSeconds ?? 3600) / 60)}
                onChange={(minutes) => onPatch(node.id, { executionTimeoutSeconds: minutes * 60 })}
              />
            </label>
            <label>
              When it finishes
              <Select
                value={node.advance ?? 'automatic'}
                onChange={(event) =>
                  onPatch(node.id, { advance: event.target.value as 'automatic' | 'manual' })
                }
              >
                <option value="automatic">Go on to the next step</option>
                <option value="manual">Wait for someone to continue</option>
              </Select>
            </label>
          </div>
          <label>
            Skills <span className="field-hint">names, comma separated</span>
            <ListInput
              value={node.skills ?? []}
              onChange={(skills) => onPatch(node.id, { skills })}
            />
          </label>
        </details>
      )}
      {node.type !== 'agent' && node.type !== 'branch' && (
        <label>
          When it finishes
          <Select
            value={node.advance ?? 'automatic'}
            onChange={(event) =>
              onPatch(node.id, { advance: event.target.value as 'automatic' | 'manual' })
            }
          >
            <option value="automatic">Go on to the next step</option>
            <option value="manual">Wait for someone to continue</option>
          </Select>
        </label>
      )}
      {node.type === 'approval' && (
        <details open={Boolean(node.humanTask)}>
          <summary>Human task</summary>
          {humanTask.outcomes.map((outcome, index) => (
            <fieldset key={`${outcome.id}-${index}`}>
              <label>
                Outcome ID
                <input
                  value={outcome.id}
                  maxLength={80}
                  onChange={(event) => {
                    const id = event.target.value;
                    const outcomes = humanTask.outcomes.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, id } : item,
                    );
                    patchTask({ ...humanTask, outcomes }, { from: outcome.id, to: id });
                  }}
                />
              </label>
              <label>
                Label
                <input
                  value={outcome.label}
                  maxLength={80}
                  onChange={(event) => {
                    const outcomes = humanTask.outcomes.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, label: event.target.value } : item,
                    );
                    patchTask({ ...humanTask, outcomes });
                  }}
                />
              </label>
              <label>
                When chosen
                <Select
                  value={outcome.effect ?? ''}
                  onChange={(event) => {
                    const outcomes = humanTask.outcomes.map((item, itemIndex) =>
                      itemIndex === index
                        ? {
                            ...item,
                            ...(event.target.value
                              ? { effect: 'approve_activity' as const }
                              : { effect: undefined }),
                          }
                        : item,
                    );
                    patchTask({ ...humanTask, outcomes });
                  }}
                >
                  <option value="">Records the decision only</option>
                  <option value="approve_activity">Also lets the waiting step run</option>
                </Select>
              </label>
              {humanTask.outcomes.length > 2 && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    patchTask({
                      ...humanTask,
                      outcomes: humanTask.outcomes.filter((_, itemIndex) => itemIndex !== index),
                    })
                  }
                >
                  Remove outcome
                </button>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className="secondary"
            disabled={humanTask.outcomes.length >= 8}
            onClick={() =>
              patchTask({
                ...humanTask,
                outcomes: [
                  ...humanTask.outcomes,
                  { id: `outcome-${humanTask.outcomes.length + 1}`, label: 'New outcome' },
                ],
              })
            }
          >
            Add outcome
          </button>
          <details>
            <summary>Response fields</summary>
            {(humanTask.form?.fields ?? []).map((field, index) => (
              <fieldset key={`${field.id}-${index}`}>
                <label>
                  Field ID
                  <input
                    value={field.id}
                    maxLength={80}
                    onChange={(event) => {
                      const fields = [...(humanTask.form?.fields ?? [])];
                      fields[index] = { ...field, id: event.target.value };
                      patchTask({ ...humanTask, form: { fields } });
                    }}
                  />
                </label>
                <label>
                  Label
                  <input
                    value={field.label}
                    maxLength={100}
                    onChange={(event) => {
                      const fields = [...(humanTask.form?.fields ?? [])];
                      fields[index] = { ...field, label: event.target.value };
                      patchTask({ ...humanTask, form: { fields } });
                    }}
                  />
                </label>
                <label>
                  Type
                  <Select
                    value={field.type}
                    onChange={(event) => {
                      const fields = [...(humanTask.form?.fields ?? [])];
                      fields[index] = {
                        id: field.id,
                        label: field.label,
                        type: event.target.value as typeof field.type,
                        ...(field.required ? { required: true } : {}),
                      };
                      patchTask({ ...humanTask, form: { fields } });
                    }}
                  >
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="boolean">Yes or no</option>
                    <option value="choice">Choice</option>
                    <option value="date">Date</option>
                  </Select>
                </label>
                <label>
                  Required
                  <input
                    type="checkbox"
                    checked={Boolean(field.required)}
                    onChange={(event) => {
                      const fields = [...(humanTask.form?.fields ?? [])];
                      fields[index] = { ...field, required: event.target.checked || undefined };
                      patchTask({ ...humanTask, form: { fields } });
                    }}
                  />
                </label>
                {field.type === 'choice' && (
                  <label>
                    Options{' '}
                    <span className="field-hint">
                      comma separated, or value:label to show a different label
                    </span>
                    <ListInput
                      value={(field.options ?? []).map((option) =>
                        option.label === option.value
                          ? option.value
                          : `${option.value}:${option.label}`,
                      )}
                      onChange={(items) => {
                        const options = items.map((item) => {
                          const [value, ...label] = item.split(':');
                          return { value, label: label.join(':') || value };
                        });
                        const fields = [...(humanTask.form?.fields ?? [])];
                        fields[index] = { ...field, options };
                        patchTask({ ...humanTask, form: { fields } });
                      }}
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    patchTask({
                      ...humanTask,
                      form: {
                        fields:
                          humanTask.form?.fields.filter((_, itemIndex) => itemIndex !== index) ??
                          [],
                      },
                    })
                  }
                >
                  Remove field
                </button>
              </fieldset>
            ))}
            <button
              type="button"
              className="secondary"
              disabled={(humanTask.form?.fields.length ?? 0) >= 32}
              onClick={() =>
                patchTask({
                  ...humanTask,
                  form: {
                    fields: [
                      ...(humanTask.form?.fields ?? []),
                      {
                        id: `field-${(humanTask.form?.fields.length ?? 0) + 1}`,
                        label: 'New field',
                        type: 'text',
                      },
                    ],
                  },
                })
              }
            >
              Add field
            </button>
          </details>
          <label>
            Who can review
            <Select
              value={humanTask.reviewerPolicy?.permission ?? ''}
              onChange={(event) =>
                patchTask({
                  ...humanTask,
                  reviewerPolicy: {
                    ...(humanTask.reviewerPolicy?.userIds
                      ? { userIds: humanTask.reviewerPolicy.userIds }
                      : {}),
                    ...(event.target.value
                      ? { permission: event.target.value as 'project.execute' | 'project.write' }
                      : {}),
                  },
                })
              }
            >
              <option value="">Project default</option>
              <option value="project.execute">People who can run work in the project</option>
              <option value="project.write">People who can edit the project</option>
            </Select>
          </label>
          <fieldset className="workflow-reviewers">
            <legend>Only these people (optional)</legend>
            {!reviewers.length && (
              <p className="muted">No one in this project to choose from yet.</p>
            )}
            {reviewers.map((choice) => (
              <label key={choice.userId}>
                <input
                  type="checkbox"
                  checked={reviewerIds.includes(choice.userId)}
                  onChange={(event) => {
                    const userIds = event.target.checked
                      ? [...reviewerIds, choice.userId]
                      : reviewerIds.filter((id) => id !== choice.userId);
                    patchTask({
                      ...humanTask,
                      reviewerPolicy: {
                        ...(humanTask.reviewerPolicy?.permission
                          ? { permission: humanTask.reviewerPolicy.permission }
                          : {}),
                        ...(userIds.length ? { userIds } : {}),
                      },
                    });
                  }}
                />
                {choice.displayName}
              </label>
            ))}
          </fieldset>
          <label>
            Deadline (minutes)
            <input
              type="number"
              min={1}
              max={525600}
              value={humanTask.dueAfterSeconds ? humanTask.dueAfterSeconds / 60 : ''}
              onChange={(event) =>
                patchTask({
                  ...humanTask,
                  dueAfterSeconds: event.target.value ? Number(event.target.value) * 60 : undefined,
                })
              }
            />
          </label>
        </details>
      )}
      {(node.type === 'agent' || node.type === 'check' || node.type === 'approval') && (
        <details open={!!node.artifact}>
          <summary>Required document</summary>
          <label>
            Relative path
            <input
              value={node.artifact?.path ?? ''}
              placeholder="docs/brief.md"
              onChange={(event) => patchArtifact(event.target.value, headings)}
            />
          </label>
          <label>
            Required headings
            <textarea
              rows={3}
              value={headings}
              placeholder="Context\nAcceptance criteria\nVerification"
              onChange={(event) => patchArtifact(node.artifact?.path ?? '', event.target.value)}
            />
          </label>
        </details>
      )}
      {node.type === 'agent' && (
        <details open={presentationBindings.length > 0}>
          <summary>What to show from this step</summary>
          {presentationBindings.map((binding, index) => (
            <div className="workflow-presentation-binding" key={`${binding.source}-${index}`}>
              <label>
                Show
                <Select
                  value={binding.source}
                  onChange={(event) => {
                    const source = event.target.value as PresentationBinding['source'];
                    patchPresentationBindings(
                      presentationBindings.map((item, itemIndex) =>
                        itemIndex === index
                          ? {
                              ...item,
                              source,
                              ...(source === 'detail'
                                ? { field: availableDetailFields[0] ?? '' }
                                : { field: undefined }),
                            }
                          : item,
                      ),
                    );
                  }}
                >
                  <option
                    value="summary"
                    disabled={presentationBindings.some(
                      (item, itemIndex) => itemIndex !== index && item.source === 'summary',
                    )}
                  >
                    Summary
                  </option>
                  <option
                    value="detail"
                    disabled={binding.source !== 'detail' && availableDetailFields.length === 0}
                  >
                    Detail field
                  </option>
                  <option
                    value="artifact"
                    disabled={presentationBindings.some(
                      (item, itemIndex) => itemIndex !== index && item.source === 'artifact',
                    )}
                  >
                    Files
                  </option>
                </Select>
              </label>
              {binding.source === 'detail' && (
                <label>
                  Declared field
                  <Select
                    value={binding.field ?? ''}
                    aria-label="Declared field"
                    onChange={(event) =>
                      patchPresentationBindings(
                        presentationBindings.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, field: event.target.value } : item,
                        ),
                      )
                    }
                  >
                    <option value="">Choose a field</option>
                    {declaredDetailFields
                      .filter((field) => !usedDetailFields.has(field) || field === binding.field)
                      .map((field) => (
                        <option key={field} value={field}>
                          {field}
                        </option>
                      ))}
                  </Select>
                </label>
              )}
              <label>
                Display label <span className="field-hint">optional</span>
                <input
                  value={binding.label ?? ''}
                  maxLength={80}
                  placeholder={binding.source === 'summary' ? 'Summary' : 'Result'}
                  onChange={(event) =>
                    patchPresentationBindings(
                      presentationBindings.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, label: event.target.value } : item,
                      ),
                    )
                  }
                />
              </label>
              <label className="workflow-primary-binding">
                <input
                  type="checkbox"
                  checked={Boolean(binding.primary)}
                  onChange={(event) =>
                    patchPresentationBindings(
                      presentationBindings.map((item, itemIndex) => ({
                        ...item,
                        primary:
                          itemIndex === index ? event.target.checked || undefined : undefined,
                      })),
                    )
                  }
                />
                Show first
              </label>
              <button
                type="button"
                className="icon-button"
                aria-label="Remove this item"
                onClick={() =>
                  patchPresentationBindings(
                    presentationBindings.filter((_, itemIndex) => itemIndex !== index),
                  )
                }
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="secondary"
            disabled={!canAddPresentationBinding(presentationBindings, availableDetailFields)}
            onClick={addPresentationBinding}
          >
            <Plus size={14} /> Add something to show
          </button>
        </details>
      )}
      {node.type === 'check' && (
        <label>
          Command to run
          <input
            value={node.checkCommand ?? ''}
            placeholder="npm test"
            onChange={(event) =>
              onPatch(node.id, { checkCommand: event.target.value, requiresCheck: true })
            }
          />
        </label>
      )}
      {node.type === 'branch' && <BranchFields node={node} onPatch={onPatch} />}{' '}
      {['child', 'parallel', 'map'].includes(node.type) && (
        <CompositionFields
          node={node}
          state={state}
          drafts={compositionJsonDrafts}
          errors={compositionJsonErrors}
          onJsonEdit={onCompositionJsonEdit}
          onPatch={onPatch}
        />
      )}
      {node.type === 'wait' && (
        <details open>
          <summary>Event</summary>
          <label>
            Wait for
            <Select
              value={
                selectedWaitEvent
                  ? `${selectedWaitEvent.id}@${selectedWaitEvent.revision}`
                  : (currentWait?.event ?? '')
              }
              onChange={(event) => selectWaitEvent(event.target.value)}
            >
              {!selectedWaitEvent && currentWait?.event && (
                <option value={currentWait.event}>{currentWait.event} · unavailable</option>
              )}
              <option value="">Choose event</option>
              {eventOptions.map((event) => (
                <option
                  key={`${event.id}@${event.revision}`}
                  value={`${event.id}@${event.revision}`}
                >
                  {eventOptions.filter((other) => other.label === event.label).length > 1
                    ? `${event.label} (version ${event.revision})`
                    : event.label}
                </option>
              ))}
              {[...legacyTicketWaitEvents]
                .filter((event) => event === currentWait?.event)
                .map((event) => (
                  <option key={event} value={event}>
                    {event} · legacy
                  </option>
                ))}
            </Select>
          </label>
          {selectedWaitEvent && (
            <>
              {selectedWaitEvent.tenantScope === 'resource' && (
                <fieldset>
                  <legend>Resource</legend>
                  <label>
                    Kind
                    <input
                      required
                      pattern="[A-Za-z][-A-Za-z0-9_.]{0,79}"
                      value={currentWait?.resourceRef?.kind ?? ''}
                      onChange={(event) =>
                        patchWait({
                          ...currentWait!,
                          resourceRef: {
                            kind: event.target.value,
                            id: currentWait?.resourceRef?.id ?? '',
                          },
                        })
                      }
                    />
                  </label>
                  <label>
                    ID
                    <input
                      required
                      pattern="[A-Za-z0-9][-A-Za-z0-9_.]{0,119}"
                      value={currentWait?.resourceRef?.id ?? ''}
                      onChange={(event) =>
                        patchWait({
                          ...currentWait!,
                          resourceRef: {
                            kind: currentWait?.resourceRef?.kind ?? '',
                            id: event.target.value,
                          },
                        })
                      }
                    />
                  </label>
                </fieldset>
              )}
              {selectedWaitEvent.correlationPaths.length > 0 && (
                <fieldset>
                  <legend>Only the event for this run</legend>
                  <label>
                    Event field
                    <Select
                      value={currentWait?.correlation?.key ?? ''}
                      onChange={(event) =>
                        patchWait({
                          ...currentWait!,
                          correlation: {
                            key: event.target.value,
                            from: currentWait?.correlation?.from ?? '',
                          },
                        })
                      }
                    >
                      <option value="">Choose field</option>
                      {selectedWaitEvent.correlationPaths.map((path) => (
                        <option key={path} value={path}>
                          {path}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label>
                    Must match
                    <Select
                      value={currentWait?.correlation?.from ?? ''}
                      onChange={(event) =>
                        patchWait({
                          ...currentWait!,
                          correlation: {
                            key: currentWait?.correlation?.key ?? '',
                            from: event.target.value,
                          },
                        })
                      }
                    >
                      <option value="">Choose value</option>
                      {compatibleCorrelationSources.map((source) => (
                        <option key={source.value} value={source.value}>
                          {source.label}
                        </option>
                      ))}
                      {currentWait?.correlation?.from &&
                        !compatibleCorrelationSources.some(
                          (source) => source.value === currentWait.correlation?.from,
                        ) && (
                          <option value={currentWait.correlation.from}>
                            {currentWait.correlation.from} · unavailable
                          </option>
                        )}
                    </Select>
                  </label>
                </fieldset>
              )}
              {selectedWaitEvent.payload.length > 0 && (
                <fieldset>
                  <legend>Conditions</legend>
                  {(currentWait?.if ?? []).map((predicate, index) => {
                    const field = selectedWaitEvent.payload.find(
                      (item) => item.path === predicate.path,
                    );
                    const updatePredicate = (next: WorkflowWaitPredicate) => {
                      patchWait({
                        ...currentWait!,
                        if: (currentWait?.if ?? []).map((item, itemIndex) =>
                          itemIndex === index ? next : item,
                        ),
                      });
                    };
                    return (
                      <div className="workflow-compose-row" key={`${predicate.path}-${index}`}>
                        <Select
                          aria-label="Condition field"
                          value={predicate.path}
                          onChange={(event) =>
                            updatePredicate({ path: event.target.value, operator: 'exists' })
                          }
                        >
                          {selectedWaitEvent.payload.map((item) => (
                            <option key={item.path} value={item.path}>
                              {humanize(item.path)} · {item.type === 'string' ? 'text' : item.type}
                            </option>
                          ))}
                        </Select>
                        <Select
                          aria-label="Condition operator"
                          value={predicate.operator}
                          onChange={(event) =>
                            updatePredicate({
                              ...predicate,
                              operator: event.target.value as typeof predicate.operator,
                              value: undefined,
                            })
                          }
                        >
                          <option value="exists">Exists</option>
                          <option value="equals">Equals</option>
                          <option value="notEquals">Does not equal</option>
                          {field?.type === 'number' && (
                            <>
                              <option value="greaterThan">Greater than</option>
                              <option value="lessThan">Less than</option>
                            </>
                          )}
                        </Select>
                        {predicate.operator !== 'exists' &&
                          (field?.type === 'enum' ? (
                            <Select
                              aria-label="Condition value"
                              value={String(predicate.value ?? '')}
                              onChange={(event) =>
                                updatePredicate({ ...predicate, value: event.target.value })
                              }
                            >
                              <option value="">Choose value</option>
                              {field.values?.map((value) => (
                                <option key={value} value={value}>
                                  {value}
                                </option>
                              ))}
                            </Select>
                          ) : field?.type === 'boolean' ? (
                            <Select
                              aria-label="Condition value"
                              value={String(predicate.value ?? '')}
                              onChange={(event) =>
                                updatePredicate({
                                  ...predicate,
                                  value:
                                    event.target.value === ''
                                      ? undefined
                                      : event.target.value === 'true',
                                })
                              }
                            >
                              <option value="">Choose value</option>
                              <option value="true">Yes</option>
                              <option value="false">No</option>
                            </Select>
                          ) : (
                            <input
                              aria-label="Condition value"
                              type={field?.type === 'number' ? 'number' : 'text'}
                              step={field?.type === 'number' ? 'any' : undefined}
                              value={String(predicate.value ?? '')}
                              onChange={(event) =>
                                updatePredicate({
                                  ...predicate,
                                  value:
                                    event.target.value === ''
                                      ? undefined
                                      : field?.type === 'number'
                                        ? Number(event.target.value)
                                        : event.target.value,
                                })
                              }
                            />
                          ))}
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Remove condition"
                          onClick={() =>
                            patchWait({
                              ...currentWait!,
                              if: currentWait?.if?.filter((_, itemIndex) => itemIndex !== index),
                            })
                          }
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    className="secondary"
                    disabled={(currentWait?.if?.length ?? 0) >= 8}
                    onClick={() =>
                      patchWait({
                        ...currentWait!,
                        if: [
                          ...(currentWait?.if ?? []),
                          { path: selectedWaitEvent.payload[0].path, operator: 'exists' },
                        ],
                      })
                    }
                  >
                    <Plus size={14} /> Add condition
                  </button>
                </fieldset>
              )}
              <label>
                Stop waiting after (seconds)
                <input
                  type="number"
                  min="1"
                  max="2592000"
                  step="1"
                  value={currentWait?.timeoutSeconds ?? ''}
                  onChange={(event) =>
                    patchWait({
                      ...currentWait!,
                      timeoutSeconds: event.target.value ? Number(event.target.value) : undefined,
                    })
                  }
                />
              </label>
              <label>
                Outcome when it stops waiting
                <Select
                  value={currentWait?.timeoutOutcome ?? ''}
                  onChange={(event) =>
                    patchWait({ ...currentWait!, timeoutOutcome: event.target.value || undefined })
                  }
                >
                  <option value="">None</option>
                  {outcomesFor(node).map((outcome) => (
                    <option key={outcome} value={outcome}>
                      {outcome}
                    </option>
                  ))}
                </Select>
              </label>
            </>
          )}
          {legacyTicketWaitEvents.has(currentWait?.event ?? '') && (
            <>
              <label>
                Ticket
                <Select
                  value={currentWait?.ticketSource ?? ''}
                  onChange={(event) =>
                    onPatch(node.id, {
                      waitFor: {
                        ...currentWait!,
                        ticketSource: event.target.value as 'active_ticket' | 'related_ticket',
                      },
                    })
                  }
                >
                  <option value="">Choose ticket</option>
                  <option value="active_ticket">Active ticket</option>
                  <option value="related_ticket">Related ticket</option>
                </Select>
              </label>
              {currentWait?.ticketSource === 'related_ticket' && (
                <label>
                  Relation kind (optional)
                  <input
                    value={currentWait.relationKind ?? ''}
                    onChange={(event) =>
                      onPatch(node.id, {
                        waitFor: { ...currentWait!, relationKind: event.target.value || undefined },
                      })
                    }
                  />
                </label>
              )}
              <label>
                Required status (optional)
                <input
                  value={currentWait?.status ?? ''}
                  onChange={(event) =>
                    onPatch(node.id, {
                      waitFor: { ...currentWait!, status: event.target.value || undefined },
                    })
                  }
                />
              </label>
            </>
          )}
        </details>
      )}
      {node.type === 'action' && (
        <ActionFields
          node={node}
          workflow={workflow}
          activities={state.workflowActivities ?? []}
          models={modelChoices(state)}
          activityJsonDrafts={activityJsonDrafts}
          activityJsonErrors={activityJsonErrors}
          onActivityJsonEdit={onActivityJsonEdit}
          onClearActivityJsonEdit={onClearActivityJsonEdit}
          boards={boards}
          projects={state.projects}
          onPatch={onPatch}
          onPatchInput={onPatchInput}
        />
      )}
      <div className="inspector-actions">
        <Select
          aria-label="Send an outcome to another step"
          defaultValue=""
          onChange={(event) => event.target.value && onConnect(node.id, event.target.value)}
        >
          <option value="">Send an outcome to…</option>
          {outcomesFor(node).map((outcome) => (
            <option key={outcome} value={outcome}>
              {humanize(outcome)}
            </option>
          ))}
        </Select>
        <button
          className="icon-button danger"
          aria-label="Delete step"
          onClick={() => onDelete(node.id)}
        >
          <Trash2 size={16} />
        </button>
      </div>
    </InspectorPanel>
  );
}

function CompositionJsonField({
  nodeId,
  name,
  label,
  value,
  drafts,
  errors,
  onEdit,
  onValue,
}: {
  nodeId: string;
  name: string;
  label: string;
  value: unknown;
  drafts: Record<string, string>;
  errors: Record<string, string>;
  onEdit: (key: string, text: string, error?: string) => void;
  onValue: (value: unknown) => void;
}) {
  const key = `${nodeId}:${name}`;
  const text = drafts[key] ?? JSON.stringify(value ?? {}, null, 2);
  const error = errors[key];
  return (
    <label>
      {label}
      <textarea
        aria-label={label}
        rows={3}
        value={text}
        aria-invalid={Boolean(error)}
        onChange={(event) => {
          const result = parseWorkflowJsonEdit(event.target.value);
          if ('error' in result) {
            onEdit(key, event.target.value, result.error);
            return;
          }
          onEdit(key, event.target.value);
          onValue(result.value);
        }}
      />
      {error && (
        <span className="workflow-validation-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

function CompositionFields({
  node,
  state,
  drafts,
  errors,
  onJsonEdit,
  onPatch,
}: {
  node: GraphNode;
  state: RuntimeState;
  drafts: Record<string, string>;
  errors: Record<string, string>;
  onJsonEdit: (key: string, text: string, error?: string) => void;
  onPatch: (id: string, patch: Partial<GraphNode>) => void;
}) {
  const [newBranchWorkflow, setNewBranchWorkflow] = useState('');
  const project = state.projects.find((item) => item.id === state.activeContext?.projectId);
  const candidates = state.workflows.filter(
    (item) =>
      item.organizationId === project?.organizationId &&
      (!item.projectId || item.projectId === project?.id) &&
      (!item.teamId || item.teamId === project?.teamId) &&
      Boolean(item.resultSchema),
  );
  const workflowValue = node.workflow ? `${node.workflow.id}@${node.workflow.version}` : '';
  const selectWorkflow = (value: string) => {
    const selected = candidates.find((item) => `${item.id}@${item.version ?? 0}` === value);
    if (selected)
      onPatch(node.id, {
        workflow: { id: selected.id, version: selected.version ?? 0 },
        workflowDigest: undefined,
        inputSchemaDigest: undefined,
        resultSchemaDigest: undefined,
      });
  };
  const workflowSelect = (value: string, onChange: (value: string) => void, label: string) => (
    <label>
      {label}
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        {!value && <option value="">Choose published workflow</option>}
        {value && !candidates.some((item) => `${item.id}@${item.version}` === value) && (
          <option value={value} disabled>
            Workflow unavailable
          </option>
        )}
        {workflowSelectionOptions(
          state,
          project?.id ?? '',
          candidates.find((item) => `${item.id}@${item.version}` === value),
        )
          .filter((item) => Boolean(item.resultSchema))
          .map((item) => (
            <option key={`${item.id}@${item.version}`} value={`${item.id}@${item.version}`}>
              {item.name}
            </option>
          ))}
      </Select>
    </label>
  );
  const patchBranch = (index: number, patch: Partial<NonNullable<GraphNode['branches']>[number]>) =>
    onPatch(node.id, {
      branches: (node.branches ?? []).map((branch, branchIndex) =>
        branchIndex === index ? { ...branch, ...patch } : branch,
      ),
    });

  return (
    <details open className="workflow-composition-fields">
      <summary>
        {node.type === 'child'
          ? 'Child workflow'
          : node.type === 'parallel'
            ? 'Parallel branches'
            : 'Map items'}
      </summary>
      {node.type !== 'parallel' &&
        workflowSelect(workflowValue, selectWorkflow, 'Workflow version')}
      {node.type === 'child' && (
        <>
          <CompositionJsonField
            nodeId={node.id}
            name="inputBindings"
            label="Inputs to send (JSON)"
            value={node.inputBindings}
            drafts={drafts}
            errors={errors}
            onEdit={onJsonEdit}
            onValue={(value) =>
              onPatch(node.id, { inputBindings: value as GraphNode['inputBindings'] })
            }
          />
          {node.outputSchema ? (
            <CompositionJsonField
              nodeId={node.id}
              name="outputSchema"
              label="Result fields (JSON)"
              value={node.outputSchema}
              drafts={drafts}
              errors={errors}
              onEdit={onJsonEdit}
              onValue={(value) =>
                onPatch(node.id, { outputSchema: value as GraphNode['outputSchema'] })
              }
            />
          ) : (
            <button
              type="button"
              className="secondary"
              onClick={() =>
                onPatch(node.id, {
                  outputSchema: {
                    type: 'object',
                    properties: {},
                    required: [],
                    additionalProperties: false,
                  },
                })
              }
            >
              Add output schema
            </button>
          )}
          <CompositionJsonField
            nodeId={node.id}
            name="outputBindings"
            label="Results to keep (JSON)"
            value={node.outputBindings}
            drafts={drafts}
            errors={errors}
            onEdit={onJsonEdit}
            onValue={(value) =>
              onPatch(node.id, { outputBindings: value as GraphNode['outputBindings'] })
            }
          />
          <label>
            Concurrent runs
            <input
              type="number"
              min="1"
              max="64"
              step="1"
              value={node.maxConcurrent ?? ''}
              onChange={(event) =>
                onPatch(node.id, {
                  maxConcurrent: event.target.value ? Number(event.target.value) : undefined,
                })
              }
            />
          </label>
          <label>
            Time limit (seconds)
            <input
              type="number"
              min="1"
              max="2592000"
              step="1"
              value={node.deadlineMs ? node.deadlineMs / 1000 : ''}
              onChange={(event) =>
                onPatch(node.id, {
                  deadlineMs: event.target.value ? Number(event.target.value) * 1000 : undefined,
                })
              }
            />
          </label>
        </>
      )}
      {node.type === 'parallel' && (
        <>
          <label>
            Finishes
            <Select
              value={node.join ?? ''}
              onChange={(event) =>
                onPatch(node.id, { join: (event.target.value || undefined) as GraphNode['join'] })
              }
            >
              <option value="">Choose when it finishes</option>
              <option value="all">When all branches finish</option>
              <option value="first_success">When one branch succeeds</option>
            </Select>
          </label>
          {(node.branches ?? []).map((branch, index) => {
            const selectedValue = `${branch.workflow.id}@${branch.workflow.version}`;
            return (
              <fieldset key={branch.id}>
                <legend>Branch {index + 1}</legend>
                <label>
                  Branch ID
                  <input
                    value={branch.id}
                    onChange={(event) => patchBranch(index, { id: event.target.value })}
                  />
                </label>
                {workflowSelect(
                  selectedValue,
                  (value) => {
                    const selected = candidates.find(
                      (item) => `${item.id}@${item.version ?? 0}` === value,
                    );
                    if (selected)
                      patchBranch(
                        index,
                        replaceWorkflowBranchRevision(branch, {
                          id: selected.id,
                          version: selected.version ?? 0,
                        }),
                      );
                  },
                  'Workflow version',
                )}
                <CompositionJsonField
                  nodeId={node.id}
                  name={`branch:${branch.id}:input`}
                  label="Inputs to send (JSON)"
                  value={branch.inputBindings}
                  drafts={drafts}
                  errors={errors}
                  onEdit={onJsonEdit}
                  onValue={(value) =>
                    patchBranch(index, { inputBindings: value as typeof branch.inputBindings })
                  }
                />
                <CompositionJsonField
                  nodeId={node.id}
                  name={`branch:${branch.id}:output`}
                  label="Results to keep (JSON)"
                  value={branch.outputBindings}
                  drafts={drafts}
                  errors={errors}
                  onEdit={onJsonEdit}
                  onValue={(value) =>
                    patchBranch(index, { outputBindings: value as typeof branch.outputBindings })
                  }
                />
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    onPatch(node.id, {
                      branches: node.branches?.filter((_, itemIndex) => itemIndex !== index),
                    })
                  }
                >
                  Remove branch
                </button>
              </fieldset>
            );
          })}
          <label>
            Workflow for new branch
            <Select
              value={newBranchWorkflow}
              onChange={(event) => setNewBranchWorkflow(event.target.value)}
            >
              <option value="">Choose published workflow</option>
              {workflowSelectionOptions(
                state,
                project?.id ?? '',
                candidates.find((item) => `${item.id}@${item.version}` === newBranchWorkflow),
              )
                .filter((item) => Boolean(item.resultSchema))
                .map((item) => (
                  <option key={`${item.id}@${item.version}`} value={`${item.id}@${item.version}`}>
                    {item.name}
                  </option>
                ))}
            </Select>
          </label>
          <button
            type="button"
            className="secondary"
            disabled={(node.branches?.length ?? 0) >= 16 || !newBranchWorkflow}
            onClick={() => {
              const target = candidates.find(
                (item) => `${item.id}@${item.version ?? 0}` === newBranchWorkflow,
              );
              if (!target) return;
              onPatch(node.id, {
                branches: [
                  ...(node.branches ?? []),
                  {
                    id: newId(),
                    workflow: { id: target.id, version: target.version ?? 0 },
                    inputBindings: {},
                    outputBindings: {},
                  },
                ],
              });
              setNewBranchWorkflow('');
            }}
          >
            Add branch
          </button>
          {node.outputSchema ? (
            <CompositionJsonField
              nodeId={node.id}
              name="outputSchema"
              label="Combined result fields (JSON)"
              value={node.outputSchema}
              drafts={drafts}
              errors={errors}
              onEdit={onJsonEdit}
              onValue={(value) =>
                onPatch(node.id, { outputSchema: value as GraphNode['outputSchema'] })
              }
            />
          ) : (
            <button
              type="button"
              className="secondary"
              onClick={() =>
                onPatch(node.id, {
                  outputSchema: {
                    type: 'object',
                    properties: {},
                    required: [],
                    additionalProperties: false,
                  },
                })
              }
            >
              Add joined result schema
            </button>
          )}
          <label>
            Concurrent branches
            <input
              type="number"
              min="1"
              max="64"
              step="1"
              value={node.maxConcurrent ?? ''}
              onChange={(event) =>
                onPatch(node.id, {
                  maxConcurrent: event.target.value ? Number(event.target.value) : undefined,
                })
              }
            />
          </label>
          <label>
            Time limit (seconds)
            <input
              type="number"
              min="1"
              max="2592000"
              step="1"
              value={node.deadlineMs ? node.deadlineMs / 1000 : ''}
              onChange={(event) =>
                onPatch(node.id, {
                  deadlineMs: event.target.value ? Number(event.target.value) * 1000 : undefined,
                })
              }
            />
          </label>
        </>
      )}
      {node.type === 'map' && (
        <>
          <CompositionJsonField
            nodeId={node.id}
            name="itemsBinding"
            label="Items to run over (JSON)"
            value={node.itemsBinding}
            drafts={drafts}
            errors={errors}
            onEdit={onJsonEdit}
            onValue={(value) =>
              onPatch(node.id, { itemsBinding: value as GraphNode['itemsBinding'] })
            }
          />
          <label>
            Item field
            <input
              value={node.itemField ?? ''}
              onChange={(event) => onPatch(node.id, { itemField: event.target.value || undefined })}
            />
          </label>
          <label>
            Index field
            <input
              value={node.indexField ?? ''}
              onChange={(event) =>
                onPatch(node.id, { indexField: event.target.value || undefined })
              }
            />
          </label>
          <CompositionJsonField
            nodeId={node.id}
            name="inputBindings"
            label="Inputs for each item (JSON)"
            value={node.inputBindings}
            drafts={drafts}
            errors={errors}
            onEdit={onJsonEdit}
            onValue={(value) =>
              onPatch(node.id, { inputBindings: value as GraphNode['inputBindings'] })
            }
          />
          {node.outputSchema ? (
            <CompositionJsonField
              nodeId={node.id}
              name="outputSchema"
              label="Result fields (JSON)"
              value={node.outputSchema}
              drafts={drafts}
              errors={errors}
              onEdit={onJsonEdit}
              onValue={(value) =>
                onPatch(node.id, { outputSchema: value as GraphNode['outputSchema'] })
              }
            />
          ) : (
            <button
              type="button"
              className="secondary"
              onClick={() =>
                onPatch(node.id, {
                  outputSchema: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {},
                      required: [],
                      additionalProperties: false,
                    },
                  },
                })
              }
            >
              Add output schema
            </button>
          )}
          <CompositionJsonField
            nodeId={node.id}
            name="outputBindings"
            label="Results to keep (JSON)"
            value={node.outputBindings}
            drafts={drafts}
            errors={errors}
            onEdit={onJsonEdit}
            onValue={(value) =>
              onPatch(node.id, { outputBindings: value as GraphNode['outputBindings'] })
            }
          />
          <label>
            Maximum items
            <input
              type="number"
              min="1"
              max="256"
              step="1"
              value={node.maxItems ?? ''}
              onChange={(event) =>
                onPatch(node.id, {
                  maxItems: event.target.value ? Number(event.target.value) : undefined,
                })
              }
            />
          </label>
          <label>
            Concurrent items
            <input
              type="number"
              min="1"
              max="64"
              step="1"
              value={node.maxConcurrent ?? ''}
              onChange={(event) =>
                onPatch(node.id, {
                  maxConcurrent: event.target.value ? Number(event.target.value) : undefined,
                })
              }
            />
          </label>
          <label>
            Time limit (seconds)
            <input
              type="number"
              min="1"
              max="2592000"
              step="1"
              value={node.deadlineMs ? node.deadlineMs / 1000 : ''}
              onChange={(event) =>
                onPatch(node.id, {
                  deadlineMs: event.target.value ? Number(event.target.value) * 1000 : undefined,
                })
              }
            />
          </label>
          <label>
            If an item fails
            <Select
              value={node.failurePolicy ?? ''}
              onChange={(event) =>
                onPatch(node.id, {
                  failurePolicy: (event.target.value || undefined) as GraphNode['failurePolicy'],
                })
              }
            >
              <option value="">Choose policy</option>
              <option value="fail_fast">Stop at the first failure</option>
              <option value="collect_errors">Finish all items and list failures</option>
            </Select>
          </label>
        </>
      )}
      {(node.type === 'child' || node.type === 'map') &&
        node.workflow &&
        !candidates.some((item) => `${item.id}@${item.version}` === workflowValue) && (
          <span role="status">That workflow version isn’t available in this project.</span>
        )}
      {node.compensations !== undefined && (
        <CompositionJsonField
          nodeId={node.id}
          name="compensations"
          label="Undo workflows (JSON)"
          value={node.compensations ?? []}
          drafts={drafts}
          errors={errors}
          onEdit={onJsonEdit}
          onValue={(value) =>
            onPatch(node.id, { compensations: value as GraphNode['compensations'] })
          }
        />
      )}
      {node.compensations === undefined && (
        <button
          type="button"
          className="secondary"
          onClick={() => onPatch(node.id, { compensations: [] })}
        >
          Add undo workflow
        </button>
      )}
    </details>
  );
}

function ActionFields({
  node,
  workflow,
  activities,
  models,
  activityJsonDrafts,
  activityJsonErrors,
  onActivityJsonEdit,
  onClearActivityJsonEdit,
  boards,
  projects,
  onPatch,
  onPatchInput,
}: {
  node: GraphNode;
  workflow: GraphWorkflow;
  activities: NonNullable<RuntimeState['workflowActivities']>;
  models: ModelChoice[];
  activityJsonDrafts: Record<string, string>;
  activityJsonErrors: Record<string, string>;
  onActivityJsonEdit: (key: string, text: string, error?: string) => void;
  onClearActivityJsonEdit: (key: string) => void;
  boards: BoardSummary[];
  projects: RuntimeState['projects'];
  onPatch: (id: string, patch: Partial<GraphNode>) => void;
  onPatchInput: (id: string, key: string, value: string) => void;
}) {
  const operation = node.operation;
  const activity = activities.find(
    (descriptor) =>
      descriptor.ref.id === node.activity?.id &&
      descriptor.ref.revision === node.activity?.revision,
  );
  const activityPinStale = activityPinIsStale(node.activityDescriptorDigest, activity?.digest);
  const permissionEditor = !activityPinStale
    ? activityPermissionEditor(activity, node.permissions)
    : null;
  const setActivity = (key: string) => {
    const selected = activities.find(
      (descriptor) => `${descriptor.ref.id}@${descriptor.ref.revision}` === key,
    );
    if (!selected) {
      onPatch(node.id, {
        activity: undefined,
        activityDescriptorDigest: undefined,
        bindings: undefined,
        operation: undefined,
        input: undefined,
      });
      return;
    }
    if (!changedActivityPin(node.activity, selected.ref)) return;
    const bindings: Record<string, WorkflowActivityBinding> = {};
    for (const key of selected.inputSchema.required ?? []) {
      const schema = selected.inputSchema.properties?.[key];
      bindings[key] = {
        literal:
          schema?.type === 'string'
            ? ''
            : schema?.type === 'boolean'
              ? false
              : schema?.type === 'array'
                ? []
                : schema?.type === 'object'
                  ? {}
                  : schema?.type === 'null'
                    ? null
                    : 0,
      };
    }
    onPatch(node.id, {
      activity: selected.ref,
      activityDescriptorDigest: undefined,
      bindings,
      operation: undefined,
      input: undefined,
    });
  };
  if (!operation || node.activity)
    return (
      <details open>
        <summary>Activity</summary>
        <label>
          What to do
          <Select
            value={node.activity ? `${node.activity.id}@${node.activity.revision}` : ''}
            onChange={(event) => setActivity(event.target.value)}
          >
            <option value="">Choose activity</option>
            {node.activity && !activity && (
              <option value={`${node.activity.id}@${node.activity.revision}`} disabled>
                Unavailable activity
              </option>
            )}
            {activities.map((descriptor) => {
              const selectedPinStale =
                descriptor.ref.id === node.activity?.id &&
                descriptor.ref.revision === node.activity?.revision &&
                activityPinIsStale(node.activityDescriptorDigest, descriptor.digest);
              return (
                <option
                  key={`${descriptor.ref.id}@${descriptor.ref.revision}`}
                  value={`${descriptor.ref.id}@${descriptor.ref.revision}`}
                  disabled={!descriptor.available || selectedPinStale}
                >
                  {activities.filter(
                    (other) => other.presentation.label === descriptor.presentation.label,
                  ).length > 1
                    ? `${descriptor.presentation.label} (version ${descriptor.ref.revision})`
                    : descriptor.presentation.label}
                  {selectedPinStale
                    ? ' · changed since it was chosen'
                    : descriptor.available
                      ? ''
                      : ' · unavailable'}
                </option>
              );
            })}
          </Select>
        </label>
        {activityPinStale && (
          <p role="status">
            This activity changed after it was chosen. Choose another version before publishing.
          </p>
        )}
        {activity && !activityPinStale && activity.resources.location === 'agent' && (
          <label>
            Model
            <Select
              value={node.model ?? ''}
              onChange={(event) => onPatch(node.id, { model: event.target.value || undefined })}
            >
              <option value="">Default model</option>
              {node.model && !models.some((model) => model.id === node.model) && (
                <option value={node.model} disabled>
                  {node.model} · unavailable
                </option>
              )}
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {permissionEditor && (
          <label>
            Tool permissions
            <Select
              value={permissionEditor.value}
              onChange={(event) => onPatch(node.id, { permissions: event.target.value })}
            >
              {permissionEditor.options.map((option) => (
                <option key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
        )}
        {activity && !activityPinStale && (
          <RegisteredActivityFields
            node={node}
            workflow={workflow}
            descriptor={activity}
            activities={activities}
            activityJsonDrafts={activityJsonDrafts}
            activityJsonErrors={activityJsonErrors}
            onActivityJsonEdit={onActivityJsonEdit}
            onClearActivityJsonEdit={onClearActivityJsonEdit}
            onPatch={onPatch}
          />
        )}
        {node.activity && !activity && (
          <p role="status">
            Pinned activity {node.activity.id}@{node.activity.revision} is unavailable.
          </p>
        )}
      </details>
    );
  const input = node.input ?? {};
  const patch =
    input.patch && typeof input.patch === 'object' ? (input.patch as Record<string, unknown>) : {};
  const setOperation = (next: ActionOperation) =>
    onPatch(node.id, {
      operation: next,
      input: actionInputDefaults(next),
    });
  const projectField = (
    <label>
      Project
      <Select
        value={displayValue(input.projectId)}
        onChange={(event) => onPatchInput(node.id, 'projectId', event.target.value)}
      >
        <option value="">Choose project</option>
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </Select>
    </label>
  );
  const field = (key: string, label: string, placeholder = '') => {
    const value = operation === 'update_ticket' ? patch[key] : input[key];
    return (
      <label>
        {label}
        <input
          value={displayValue(value)}
          placeholder={placeholder}
          onChange={(event) =>
            operation === 'update_ticket'
              ? onPatch(node.id, {
                  input: { ...input, patch: { ...patch, [key]: event.target.value } },
                })
              : onPatchInput(node.id, key, event.target.value)
          }
        />
      </label>
    );
  };
  const board = boards.find((item) => item.id === input.boardId);
  return (
    <details open>
      <summary>Action</summary>
      <label>
        Operation
        <Select
          value={operation}
          onChange={(event) => setOperation(event.target.value as ActionOperation)}
        >
          {!Object.hasOwn(operationLabels, operation) && (
            <option value={operation}>Unsupported: {operation}</option>
          )}
          {Object.entries(operationLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </label>
      {operation === 'create_ticket' && (
        <>
          {projectField}
          {field('title', 'Title', 'Follow-up work')}
          {field('description', 'Description')}
          {field('status', 'Status', 'Backlog')}
          {field('label', 'Label')}
          {field('agent', 'Agent', 'Unassigned')}
          {field('priority', 'Priority', 'Medium')}
        </>
      )}
      {operation === 'create_related_ticket' && (
        <>
          {field('title', 'Title')}
          {field('description', 'Description')}
          {field('kind', 'Relation kind', 'related')}
          <label>
            Board (optional)
            <Select
              value={displayValue(input.boardId)}
              onChange={(event) => onPatchInput(node.id, 'boardId', event.target.value)}
            >
              <option value="">Project default</option>
              {boards.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </label>
          {field('status', 'Status (optional)')}
        </>
      )}
      {operation === 'send_external_reply' && (
        <>
          {field('connectionId', 'Connection')}
          {field('sourceNodeId', 'Draft step')}
          {field('field', 'Submitted draft field')}
        </>
      )}
      {operation === 'set_external_status' && (
        <>
          {field('connectionId', 'Connection')}
          {field('status', 'Source status')}
          {field('evidenceReply', 'Supporting reply')}
        </>
      )}
      {operation === 'update_ticket' && (
        <>
          <label>
            Ticket selector
            <Select
              value={displayValue(input.ticketSource ?? 'active_ticket')}
              onChange={(event) => onPatchInput(node.id, 'ticketSource', event.target.value)}
            >
              <option value="active_ticket">Active ticket</option>
              <option value="last_created">Last created ticket</option>
            </Select>
          </label>
          {field('status', 'Status (optional)')}
          {field('title', 'Title (optional)')}
          {field('description', 'Description (optional)')}
          {field('label', 'Label (optional)')}
          {field('priority', 'Priority (optional)')}
        </>
      )}
      {operation === 'move_ticket' && (
        <>
          <label>
            Ticket selector
            <Select
              value={displayValue(input.ticketSource ?? 'active_ticket')}
              onChange={(event) => onPatchInput(node.id, 'ticketSource', event.target.value)}
            >
              <option value="active_ticket">Active ticket</option>
              <option value="last_created">Last created ticket</option>
            </Select>
          </label>
          <label>
            Board
            <Select
              value={displayValue(input.boardId)}
              onChange={(event) => onPatchInput(node.id, 'boardId', event.target.value)}
            >
              <option value="">Choose board</option>
              {boards.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Column
            <Select
              value={displayValue((input.placement as { columnId?: string } | undefined)?.columnId)}
              onChange={(event) =>
                onPatch(node.id, {
                  input: { ...input, placement: { columnId: event.target.value } },
                })
              }
            >
              <option value="">Choose column</option>
              {(board?.columns ?? []).map((column) => (
                <option key={column.id} value={column.id}>
                  {column.name}
                </option>
              ))}
            </Select>
          </label>
        </>
      )}
    </details>
  );
}

function RegisteredActivityFields({
  node,
  workflow,
  descriptor,
  activities,
  activityJsonDrafts,
  activityJsonErrors,
  onActivityJsonEdit,
  onClearActivityJsonEdit,
  onPatch,
}: {
  node: GraphNode;
  workflow: GraphWorkflow;
  descriptor: WorkflowActivityDescriptor;
  activities: NonNullable<RuntimeState['workflowActivities']>;
  activityJsonDrafts: Record<string, string>;
  activityJsonErrors: Record<string, string>;
  onActivityJsonEdit: (key: string, text: string, error?: string) => void;
  onClearActivityJsonEdit: (key: string) => void;
  onPatch: (id: string, patch: Partial<GraphNode>) => void;
}) {
  const bindings = node.bindings ?? {};
  const priorNodes = workflow.nodes.filter((candidate) => {
    if (candidate.id === node.id) return false;
    const reachable = new Set([candidate.id]);
    for (let changed = true; changed;) {
      changed = false;
      for (const edge of workflow.edges)
        if (reachable.has(edge.from) && !reachable.has(edge.to)) {
          reachable.add(edge.to);
          changed = true;
        }
    }
    return reachable.has(node.id);
  });
  const sources: { key: string; label: string; binding: WorkflowActivityBinding }[] = [];
  for (const { path } of declaredObjectPaths(workflow.runInputSchema, 256)) {
    const binding: WorkflowActivityBinding = { from: { kind: 'run_input', path } };
    sources.push({
      key: activitySourceOptionKey(binding),
      label: `Run input · ${activitySchemaPathLabel(path)}`,
      binding,
    });
  }
  for (const sourceNode of priorNodes) {
    const ref = sourceNode.activity;
    const source =
      ref &&
      activities.find((value) => value.ref.id === ref.id && value.ref.revision === ref.revision);
    for (const { path } of declaredObjectPaths(
      source?.outputSchema,
      Math.max(0, 256 - sources.length),
    )) {
      const binding: WorkflowActivityBinding = {
        from: { kind: 'activity_output', nodeId: sourceNode.id, path },
      };
      sources.push({
        key: activitySourceOptionKey(binding),
        label: `${sourceNode.name} · ${activitySchemaPathLabel(path)}`,
        binding,
      });
    }
  }
  const update = (key: string, value: WorkflowActivityBinding | undefined) => {
    const next = { ...bindings };
    if (value) next[key] = value;
    else delete next[key];
    onPatch(node.id, { bindings: next });
  };
  const literal = (key: string, schema: WorkflowJsonSchema, value: unknown) => {
    const set = (next: unknown) => update(key, { literal: next });
    if (schema.enum)
      return (
        <Select
          aria-label={`${humanize(key)} value`}
          value={activityEnumOptionIndex(schema.enum, value)}
          onChange={(event) => set(activityEnumValueAt(schema.enum ?? [], event.target.value))}
        >
          <option value="">Choose</option>
          {schema.enum.map((item, index) => (
            <option key={index} value={String(index)}>
              {item === null
                ? 'Empty'
                : typeof item === 'object'
                  ? JSON.stringify(item)
                  : String(item)}
            </option>
          ))}
        </Select>
      );
    if (schema.type === 'boolean')
      return (
        <Select
          aria-label={`${humanize(key)} value`}
          value={String(Boolean(value))}
          onChange={(event) => set(event.target.value === 'true')}
        >
          <option value="true">Yes</option>
          <option value="false">No</option>
        </Select>
      );
    if (schema.type === 'null')
      return (
        <Select aria-label={`${humanize(key)} value`} value="null" onChange={() => set(null)}>
          <option value="null">Empty</option>
        </Select>
      );
    if (schema.type === 'number' || schema.type === 'integer')
      return (
        <input
          type="number"
          aria-label={`${humanize(key)} value`}
          value={typeof value === 'number' ? value : ''}
          min={schema.minimum}
          max={schema.maximum}
          step={schema.type === 'integer' ? 1 : 'any'}
          onChange={(event) => set(event.target.value === '' ? '' : Number(event.target.value))}
        />
      );
    if (schema.type === 'object' || schema.type === 'array') {
      const editKey = activityJsonEditKey(node.id, descriptor.ref, key);
      const text =
        activityJsonDrafts[editKey] ??
        JSON.stringify(value ?? (schema.type === 'object' ? {} : []), null, 2);
      const error = activityJsonErrors[editKey];
      return (
        <>
          <textarea
            aria-label={`${humanize(key)} JSON value`}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${editKey}-error` : undefined}
            value={text}
            rows={3}
            onChange={(event) => {
              const result = parseActivityJsonEdit(event.target.value, schema);
              if ('error' in result) {
                onActivityJsonEdit(editKey, event.target.value, result.error);
                return;
              }
              onActivityJsonEdit(editKey, event.target.value);
              set(result.value);
            }}
          />
          {error && (
            <span className="workflow-validation-error" id={`${editKey}-error`} role="alert">
              {error}
            </span>
          )}
        </>
      );
    }
    return (
      <input
        aria-label={`${humanize(key)} value`}
        value={typeof value === 'string' ? value : ''}
        maxLength={schema.maxLength}
        onChange={(event) => set(event.target.value)}
      />
    );
  };
  return (
    <div className="workflow-activity-fields">
      {!descriptor.available && <p>This version of the activity isn’t available.</p>}
      {(descriptor.presentation.description ||
        descriptor.effect ||
        descriptor.resources.location) && (
        <details>
          <summary>Activity details</summary>
          {descriptor.presentation.description && <p>{descriptor.presentation.description}</p>}
          <small>
            {activityEffectLabels[descriptor.effect]} ·{' '}
            {activityLocationLabels[descriptor.resources.location]}
          </small>
        </details>
      )}
      {Object.entries(descriptor.inputSchema.properties ?? {}).map(([key, schema]) => {
        const binding = bindings[key];
        const reference = binding && 'from' in binding ? binding.from : undefined;
        const sourceKey = activityBindingSourceKey(binding);
        const editKey = activityJsonEditKey(node.id, descriptor.ref, key);
        const sourceUnavailable = Boolean(
          reference &&
          !activityBindingSourceIsAvailable(
            binding,
            sources.map((source) => source.binding),
          ),
        );
        return (
          <label key={key}>
            {humanize(key)}
            {descriptor.inputSchema.required?.includes(key) ? ' · required' : ''}
            <Select
              aria-label={`${humanize(key)} binding source`}
              value={activityBindingSelectionValue(binding)}
              onChange={(event) => {
                onClearActivityJsonEdit(editKey);
                if (event.target.value === 'omit') update(key, undefined);
                else if (event.target.value === 'literal')
                  update(key, {
                    literal:
                      schema.type === 'string'
                        ? ''
                        : schema.type === 'boolean'
                          ? false
                          : schema.type === 'array'
                            ? []
                            : schema.type === 'object'
                              ? {}
                              : schema.type === 'null'
                                ? null
                                : 0,
                  });
                else
                  update(key, sources.find((source) => source.key === event.target.value)?.binding);
              }}
            >
              {!descriptor.inputSchema.required?.includes(key) ? (
                <option value="omit">Omit</option>
              ) : (
                !binding && (
                  <option value="omit" disabled>
                    Required value missing
                  </option>
                )
              )}
              <option value="literal">Value</option>
              {sourceUnavailable && (
                <option value={sourceKey} disabled>
                  Configured source unavailable
                </option>
              )}
              {sources.map((source) => (
                <option key={source.key} value={source.key}>
                  {source.label}
                </option>
              ))}
            </Select>
            {binding && 'literal' in binding && literal(key, schema, binding.literal)}
          </label>
        );
      })}
    </div>
  );
}

function EdgeInspector({
  edge,
  graph,
  onPatch,
  onDelete,
  onClose,
}: {
  edge: GraphEdge;
  graph: GraphWorkflow;
  onPatch: (id: string, patch: Partial<GraphEdge>) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <InspectorPanel label="Route settings" onClose={onClose}>
      <div className="inspector-heading">
        <div>
          <span className="inspector-kicker">Route</span>
          <strong>{edge.outcome || 'Unnamed outcome'}</strong>
        </div>
        <button className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <label>
        From
        <Select
          value={edge.from}
          onChange={(event) => onPatch(edge.id, { from: event.target.value })}
        >
          {graph.nodes.map((node) => (
            <option key={node.id} value={node.id}>
              {node.name || 'Untitled'}
            </option>
          ))}
        </Select>
      </label>
      <label>
        To
        <Select value={edge.to} onChange={(event) => onPatch(edge.id, { to: event.target.value })}>
          {graph.nodes.map((node) => (
            <option key={node.id} value={node.id}>
              {node.name || 'Untitled'}
            </option>
          ))}
        </Select>
      </label>
      <label>
        Outcome
        <input
          value={edge.outcome}
          onChange={(event) => onPatch(edge.id, { outcome: event.target.value })}
        />
      </label>
      <button className="secondary danger-button" onClick={() => onDelete(edge.id)}>
        <Trash2 size={14} />
        Delete route
      </button>
    </InspectorPanel>
  );
}

function BranchFields({
  node,
  onPatch,
}: {
  node: GraphNode;
  onPatch: (id: string, patch: Partial<GraphNode>) => void;
}) {
  const condition = node.condition ?? {
    source: 'ticket' as ConditionSource,
    field: '',
    operator: 'equals' as ConditionOperator,
    value: '',
    valueType: 'text' as ConditionValueType,
    trueOutcome: 'yes',
    falseOutcome: 'no',
  };
  const update = (patch: Partial<Condition>) =>
    onPatch(node.id, {
      condition: { ...condition, ...patch },
      outcomes: [
        patch.trueOutcome ?? condition.trueOutcome,
        patch.falseOutcome ?? condition.falseOutcome,
      ],
    });
  const changeOperator = (operator: ConditionOperator) =>
    update({
      operator,
      valueType:
        operator === 'exists'
          ? 'boolean'
          : condition.operator === 'exists'
            ? 'text'
            : condition.valueType,
      value:
        operator === 'exists' ? (condition.value === 'false' ? 'false' : 'true') : condition.value,
    });
  const changeValueType = (valueType: ConditionValueType) =>
    update({
      valueType,
      value:
        valueType === 'null'
          ? ''
          : valueType === 'boolean'
            ? condition.value === 'false'
              ? 'false'
              : 'true'
            : condition.value,
    });
  const valueControl =
    condition.valueType === 'null' ? (
      <span>Empty</span>
    ) : condition.valueType === 'boolean' ? (
      <Select
        value={condition.value === 'false' ? 'false' : condition.value === 'true' ? 'true' : ''}
        onChange={(event) => update({ value: event.target.value })}
      >
        <option value="">Choose value</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </Select>
    ) : (
      <input
        type={condition.valueType === 'number' ? 'number' : 'text'}
        value={condition.value}
        onChange={(event) => update({ value: event.target.value })}
      />
    );
  return (
    <details open>
      <summary>Branch condition</summary>
      <div className="inspector-two">
        <label>
          Source
          <Select
            value={condition.source}
            onChange={(event) => update({ source: event.target.value as ConditionSource })}
          >
            <option value="ticket">Ticket</option>
            <option value="submission">Step result</option>
            <option value="actionResult">Action result</option>
            <option value="context">Context</option>
          </Select>
        </label>
        <label>
          Operator
          <Select
            value={condition.operator}
            onChange={(event) => changeOperator(event.target.value as ConditionOperator)}
          >
            <option value="equals">Equals</option>
            <option value="notEquals">Does not equal</option>
            <option value="exists">Exists</option>
          </Select>
        </label>
      </div>
      <label>
        Field path
        <input
          value={condition.field}
          placeholder="status"
          onChange={(event) => update({ field: event.target.value })}
        />
      </label>
      {condition.operator === 'exists' ? (
        <label>
          Must exist
          <Select
            value={condition.value === 'false' ? 'false' : 'true'}
            onChange={(event) => update({ value: event.target.value, valueType: 'boolean' })}
          >
            <option value="true">Yes</option>
            <option value="false">No</option>
          </Select>
        </label>
      ) : (
        <>
          <label>
            Value type
            <Select
              value={condition.valueType}
              onChange={(event) => changeValueType(event.target.value as ConditionValueType)}
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="boolean">Yes or no</option>
              <option value="null">Empty</option>
            </Select>
          </label>
          <label>Value{valueControl}</label>
        </>
      )}
      <div className="inspector-two">
        <label>
          True outcome
          <input
            value={condition.trueOutcome}
            onChange={(event) => update({ trueOutcome: event.target.value })}
          />
        </label>
        <label>
          False outcome
          <input
            value={condition.falseOutcome}
            onChange={(event) => update({ falseOutcome: event.target.value })}
          />
        </label>
      </div>
    </details>
  );
}
