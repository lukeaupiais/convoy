import type { Board, RuntimeState, Ticket, WorkflowDefinition } from '../../shared/api/runtime';
import { defaultModel, modelReady } from '../../shared/lib/models';

/** What an agent needs before it can take a ticket, in the order to set it up. */
export type DelegationGap = 'model' | 'runner' | 'workflow';

export type Delegation = {
  workflow?: WorkflowDefinition;
  model: string;
  /** Where the run goes, by name, such as "This computer". */
  runnerName?: string;
  missing: DelegationGap[];
};

/** The latest published version of each workflow this ticket's project can run. */
export function projectWorkflows(state: RuntimeState, projectId: string) {
  const project = state.projects.find((value) => value.id === projectId);
  const latest = new Map<string, WorkflowDefinition>();
  for (const workflow of state.workflows) {
    if (
      workflow.organizationId !== project?.organizationId ||
      (workflow.projectId && workflow.projectId !== projectId) ||
      (workflow.teamId && workflow.teamId !== project?.teamId)
    )
      continue;
    const previous = latest.get(workflow.id);
    if (!previous || (workflow.version ?? 1) > (previous.version ?? 1))
      latest.set(workflow.id, workflow);
  }
  return [...latest.values()];
}

/** Whether a run of this workflow needs its own copy of the code, as the daemon decides it. */
const needsWorkspace = (workflow: WorkflowDefinition) =>
  (workflow.nodes ?? []).some(
    (node) =>
      node.artifact ||
      node.kind === 'check' ||
      node.requiresCheck ||
      (node.kind === 'action' && node.operation === 'inspect_changes'),
  );

/**
 * How assigning an agent would run this ticket: the project's default workflow and model, on the
 * project's runner, and what is still missing before that can start.
 */
export function delegation(state: RuntimeState, ticket: Pick<Ticket, 'projectId'>): Delegation {
  const project = state.projects.find((value) => value.id === ticket.projectId);
  const workflows = projectWorkflows(state, ticket.projectId);
  const defaultId =
    state.defaultWorkflowIds?.projects[ticket.projectId] ??
    state.defaultWorkflowIds?.organizations[project?.organizationId ?? ''];
  const workflow = workflows.find((value) => value.id === defaultId) ?? workflows[0];
  const model = defaultModel(state);
  const placement = project?.placement;
  const runnerName =
    placement?.mode === 'pinned'
      ? state.runners?.find((runner) => runner.id === placement.runnerId)?.name
      : placement?.mode === 'pool'
        ? state.runnerPools?.find((pool) => pool.id === placement.poolId)?.name
        : undefined;
  const missing: DelegationGap[] = [];
  if (!model || !modelReady(state, model)) missing.push('model');
  if (!runnerName && (!workflow || needsWorkspace(workflow))) missing.push('runner');
  if (!workflow) missing.push('workflow');
  return { workflow, model, runnerName, missing };
}

/** The line under an agent in the assignee picker: what assigning it starts. */
export function delegationHint({ workflow, runnerName, missing }: Delegation) {
  if (missing.length) return 'Needs setting up first';
  return runnerName ? `Starts ${workflow!.name} on ${runnerName}` : `Starts ${workflow!.name}`;
}

/**
 * The column an agent moves the ticket to when it starts: the board's In progress column, when the
 * ticket sits in a column before it. A ticket already further along stays where it is.
 */
export function startColumn(board: Board, columnId: string) {
  const columns = board.columns;
  const target = columns.findIndex((column) => (column.value ?? column.name) === 'In progress');
  const current = columns.findIndex((column) => column.id === columnId);
  return target > current && current >= 0 ? columns[target] : undefined;
}
