import type { Session } from '../../shared/api/runtime';
import { reviewFiles, type ReviewFile } from './review-diff';

export type ReviewCheck = {
  name: string;
  state: 'passed' | 'failed' | 'ignored';
  detail: string;
  output: string;
};

/**
 * A change someone is asked to review, whatever produced it. An agent's workspace is the first
 * source; a pull request can become another without the page changing.
 */
export type ReviewChange = {
  title: string;
  /** Who made it and where it came from, such as the agent and its workflow step. */
  origin: string;
  branch?: string;
  files: ReviewFile[];
  checks: ReviewCheck[];
  /** False until the changes have been looked up at least once. */
  loaded: boolean;
  truncated: boolean;
};

/** An agent's workspace as a change to review. */
export function agentChange(session: Session, ticketTitle?: string): ReviewChange {
  const step = session.workflow?.nodes.find((node) => node.id === session.flow?.nodeId)?.name;
  return {
    title: ticketTitle ?? session.title,
    origin: ['Agent', session.workflow?.name, step].filter(Boolean).join(' · '),
    branch: session.workspace?.branch,
    files: reviewFiles(session.review),
    // The latest run of each command first.
    checks: [...session.checks].reverse().map((check) => ({
      name: check.command,
      state: check.concurrent ? 'ignored' : check.code === 0 ? 'passed' : 'failed',
      detail: check.concurrent
        ? 'Doesn’t count · ran while other work was changing files'
        : check.code === 0
          ? 'Passed'
          : `Failed (exit ${check.code})`,
      output: check.output,
    })),
    loaded: !!session.review,
    truncated: !!session.review?.truncated,
  };
}

/** "3 files · +42 −9", the size of a change at a glance. */
export function changeSize(files: ReviewFile[]) {
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return { additions, deletions };
}
