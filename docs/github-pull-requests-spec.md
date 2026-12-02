# GitHub pull requests spec

Status: Proposed.

## Purpose

The review page shows an agent's workspace changes: files, diff, checks, and
the workflow step waiting on the review. Changes people make arrive as GitHub
pull requests, which Convoy doesn't see. This spec adds a pull request as a
second source for the same review page, so a team reviews every change in one
place, whoever wrote it.

## Decision

- **One page, two sources.** The review page renders a change: a title, an
  origin, a branch, files, checks, and the decision. An agent workspace and a
  pull request both produce one. Nothing on the page depends on which source it
  came from, except the link out to GitHub.
- **GitHub stays the record.** Approve and Request changes on a pull request
  post a GitHub review as the reviewer. Merging happens on GitHub. Convoy
  never keeps its own approval state for a pull request.
- **Pull requests belong to tickets.** A pull request is linked to a ticket
  when its branch or title contains the ticket's ID, such as `cvy-16` or
  `CVY-16`, or when someone links it by hand from the ticket.
- **The Inbox shows what waits on you.** A linked pull request appears under
  Reviews when you are a requested reviewer and haven't reviewed its latest
  commit.

## Connection

An organization administrator adds a GitHub connection on the
**Integrations** page. It holds an owner, a list of repositories, and a
credential: a GitHub App installation or a token, read from the credential
store, never shown again. The connection is governed like provider and board
connections. Revoking it stops sync. Linked pull requests stay listed with
their last known state and a note that the connection is off.

Each person links their own GitHub account under **Settings**. Their reviews
are posted as them. Without a linked account the page shows the change
read-only, with a link to review it on GitHub.

## Model

```ts
type PullRequestLink = {
  connectionId: string;
  repository: string; // owner/name
  number: number;
  ticketId?: number;
  title: string;
  author: { login: string; userId?: string };
  branch: string;
  base: string;
  state: 'open' | 'closed' | 'merged';
  headSha: string;
  requestedReviewers: string[]; // GitHub logins
  checks: { name: string; state: 'passed' | 'failed' | 'pending' | 'skipped'; url?: string }[];
  reviews: { login: string; state: 'approved' | 'changes_requested' | 'commented'; sha: string }[];
  updatedAt: string;
};
```

The diff isn't stored. The page fetches it on open, as it does for an agent
workspace, and caches it by `headSha`.

## Sync

The daemon receives GitHub webhooks for `pull_request`, `pull_request_review`,
`check_run` and `check_suite` when it is reachable. A poll every five minutes
covers missed deliveries and daemons without a public address. Sync updates
`PullRequestLink` records only; it never edits tickets beyond adding a link
and an activity entry ("Sam opened pull request #42").

## Commands

- `linkPullRequest` and `unlinkPullRequest` on a ticket.
- `pullRequestDiff` returns the files and diff for the current head.
- `reviewPullRequest` posts a GitHub review: `approve`, or `requestChanges`
  with the reviewer's text. It fails when the head moved since the page
  loaded, and the page asks the reviewer to refresh.

## Out of scope

Merging from Convoy, line comments, GitLab and Bitbucket, and opening pull
requests for agent work. That last one is a separate, later step.

## Decided

1. Personal access tokens come first. A connection names the server
   environment variable (`CONVOY_GITHUB_TOKEN_*`) that holds a fine-grained
   token. A GitHub App can be added later behind the same connection.
2. A merged pull request leaves its ticket where it is. Merging shows on the
   ticket; people move the ticket themselves.
