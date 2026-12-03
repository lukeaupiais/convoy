import type { RuntimeState, WorkflowRun } from '../../shared/api/runtime';
import { workflowForRun, workflowRunLabel } from './workflow-runs';
import type { RunWord } from '../../shared/lib/run-state';

/** Runs started for a ticket open on the ticket; the rest open in Workflows. */
export type ProjectRunTarget = { kind: 'run'; id: string } | { kind: 'ticket'; id: number };

export type ProjectRunRow = {
  run: WorkflowRun;
  name: string;
  ticket?: { id: number; title: string };
  status: RunWord;
  needsYou: boolean;
  at: string;
  target: ProjectRunTarget;
};

/** The run states that need a person. */
const needsYouStates = [
  'waiting_gate',
  'failed',
  'interrupted',
  'awaiting_continue',
  'awaiting_submission',
];

/** A project's workflow runs, the ones that need you first, then the most recently changed. */
export function projectRuns(state: RuntimeState, projectId: string): ProjectRunRow[] {
  const effects = (state.workflowEffects ?? []).filter((effect) =>
    ['uncertain', 'blocked'].includes(effect.status),
  );
  return (state.workflowRuns ?? [])
    .filter((run) => run.projectId === projectId)
    .map((run): ProjectRunRow => {
      const effect = effects.find((value) => value.effectKey.startsWith(`${run.id}:`));
      // A decision someone else must make is shown, but it does not need you.
      const decidedElsewhere =
        run.status === 'waiting_gate' && run.humanTaskReviewerEligible === false;
      const needsYou = !!effect || (needsYouStates.includes(run.status) && !decidedElsewhere);
      const ticket = state.tickets.find((value) => value.id === run.activeTicketId);
      return {
        run,
        name: workflowForRun(run, state.workflows)?.name ?? 'Workflow run',
        ticket: ticket && { id: ticket.id, title: ticket.title },
        status: effect
          ? effect.status === 'blocked'
            ? 'Failed'
            : 'Needs you'
          : workflowRunLabel(run),
        needsYou,
        at: run.updatedAt ?? run.startedAt,
        target:
          !run.independent && ticket
            ? { kind: 'ticket', id: ticket.id }
            : { kind: 'run', id: run.id },
      };
    })
    .sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.at.localeCompare(a.at));
}
