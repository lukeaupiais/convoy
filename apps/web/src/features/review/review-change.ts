import type { PullRequestLink, Session } from '../../shared/api/runtime';
import { reviewFiles, type ReviewFile } from './review-diff';

export type ReviewCheck = {
  name: string;
  state: 'passed' | 'failed' | 'ignored';
  detail: string;
  output: string;
  /** Where the check's own log lives, when it ran somewhere else such as GitHub. */
  url?: string;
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
  /** What the author says the change does, in their own words. */
  summary?: string;
  files: ReviewFile[];
  checks: ReviewCheck[];
  /** False until the changes have been looked up at least once. */
  loaded: boolean;
  truncated: boolean;
};

/** The first paragraph of some text, cut to 400 characters. */
function firstParagraph(text: string | undefined) {
  const paragraph = text
    ?.trim()
    .split(/\n\s*\n/)[0]
    ?.trim();
  if (!paragraph) return undefined;
  return paragraph.length > 400 ? `${paragraph.slice(0, 399).trimEnd()}…` : paragraph;
}

/** The first paragraph of the agent's last reply, which usually says what it did. */
const agentSummary = (session: Session) =>
  firstParagraph(
    [...session.events].reverse().find((event) => event.type === 'assistant' && event.text)?.text,
  );

/** An agent's workspace as a change to review. */
export function agentChange(session: Session, ticketTitle?: string): ReviewChange {
  const step = session.workflow?.nodes.find((node) => node.id === session.flow?.nodeId)?.name;
  return {
    title: ticketTitle ?? session.title,
    origin: ['Agent', session.workflow?.name, step].filter(Boolean).join(' · '),
    branch: session.workspace?.branch,
    summary: agentSummary(session),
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

const checkDetail = { passed: 'Passed', failed: 'Failed', pending: 'Running', skipped: 'Skipped' };

/** A GitHub pull request as a change to review. `diff` is undefined until it has been fetched. */
export function pullRequestChange(pull: PullRequestLink, diff: string | undefined): ReviewChange {
  return {
    title: pull.title,
    origin: `${pull.author.login} · GitHub pull request #${pull.number}`,
    branch: `${pull.branch} → ${pull.base}`,
    summary: firstParagraph(pull.description),
    files: reviewFiles(diff === undefined ? undefined : { status: '', diff }),
    checks: pull.checks.map((check) => ({
      name: check.name,
      state: check.state === 'passed' || check.state === 'failed' ? check.state : 'ignored',
      detail: checkDetail[check.state],
      output: '',
      url: check.url,
    })),
    loaded: diff !== undefined,
    truncated: false,
  };
}

/** Each reviewer's latest review, saying when it was on an older commit. */
export function reviewStates(pull: PullRequestLink) {
  const latest = new Map<string, PullRequestLink['reviews'][number]>();
  for (const review of pull.reviews)
    if (review.state !== 'commented') latest.set(review.login, review);
  return [...latest.values()].map(
    (review) =>
      `${review.login} ${review.state === 'approved' ? 'approved' : 'requested changes'}${review.sha === pull.headSha ? '' : ' on an older commit'}`,
  );
}

/** "3 files · +42 −9", the size of a change at a glance. */
export function changeSize(files: ReviewFile[]) {
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return { additions, deletions };
}
