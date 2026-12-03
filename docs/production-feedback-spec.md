# Production feedback spec

Status: Proposed.

## Purpose

Teams find out what broke in production from an error tracker and what shipped
from their host's deploy list. Neither knows about the ticket that caused or
will fix the problem. This spec adds a **Production** view to each project. It
shows the project's errors and deploys, read from the tools the team already
uses, and turns an error into a ticket in one step.

Convoy observes delivery. It never deploys, rolls back, or resolves errors.
Those stay in the source tools, which remain the record.

## Decision

- **Integrate, don't monitor.** Errors come from Sentry. Deploys come from
  GitHub deployments, which Vercel, Netlify, Render, Fly and most CI deploy
  steps already publish. Convoy runs no agent, collector, or log store.
- **Read on open.** Lists and details are fetched from the source when the
  page opens and cached for one minute. Convoy stores only the links between
  errors and tickets.
- **One action.** An error's only action in Convoy is **Create ticket**.
  Assigning, resolving, and ignoring stay in Sentry, reached by **Open in
  Sentry**.
- **Progressive disclosure.** An error opens on its stack trace. The logs
  before the error (Sentry breadcrumbs) and tags sit in collapsed sections.

## Setup

A project administrator connects Production under the project's
**Integrations** settings:

- **Sentry:** host (default `https://sentry.io`), organization slug, one or
  more project slugs, and the server environment variable that holds an auth
  token (`CONVOY_SENTRY_TOKEN_*`, scopes `event:read` and `project:read`). The
  token is never stored or shown.
- **Deploys:** a repository from one of the organization's GitHub
  connections. No new credential is needed; the connection's token needs
  Deployments: read.

The **Production** sidebar item appears on a project once either source is
set. Its tabs are **Errors** and **Deploys**, and a tab shows only when its
source is set.

## Model

```ts
type ProductionSource = {
  id: string;
  organizationId: string;
  projectId: string;
  sentry?: { host: string; organization: string; projects: string[]; credentialEnv: string };
  deploys?: { githubConnectionId: string; repository: string };
  revision: number;
};

type ProductionErrorLink = {
  id: string;
  projectId: string;
  issueId: string; // Sentry issue ID
  shortId: string; // AFFIO-WEB-1A
  title: string;
  culprit: string;
  url: string;
  ticketId: number;
  createdAt: string;
};
```

## Errors

The list matches Sentry's Issues list: unresolved issues for the source's
projects, newest activity first, with a 24-hour trend, last seen, event count,
and user count. Filters are environment and period. An error that has a ticket
shows the ticket's key.

The detail shows the title and culprit, a summary line (events, users, last
seen, first seen and its release, environment), the latest event's stack trace
with in-app frames expanded, and collapsed **Logs before the error** and
**Tags**. A side column lists release, browser, URL and the linked ticket.

**Create ticket** creates a ticket on the project's board, in its first
column, with a title from the error, a description that names the exception,
culprit, counts and release, and a link to the issue. The ticket shows a
**Production error** section, like its Pull requests section, with the
error's current state and a link out. Activity records "created this ticket
from a production error". Creating a ticket for an error that already has one
opens the existing ticket.

## Deploys

The list matches Vercel's Deployments list: environment, status (Ready,
Building, Failed, Inactive), commit message, short SHA and author, branch, and
time. The newest successful deploy to each environment is marked **Current**.
A ticket key in a commit message or branch links to the ticket. A row opens the
deployment's page on its host.

## Commands

- `saveProductionSource`, `deleteProductionSource`, `probeProductionSource`:
  project administrators.
- `productionErrors` (`projectId`, `environment?`, `period?`),
  `productionError` (`projectId`, `issueId`), `productionDeploys`
  (`projectId`), and `createTicketFromError` (`projectId`, `issueId`):
  people who can work on the project's tickets.

## Out of scope

Writing back to Sentry (resolve, assign, comment), raw log search, alerts and
Inbox notifications for new errors, error trackers other than Sentry, deploy
sources other than GitHub deployments, and starting deploys or rollbacks.
