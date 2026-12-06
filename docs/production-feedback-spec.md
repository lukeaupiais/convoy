# Production feedback spec

Status: Proposed.

## Purpose

Teams find out what broke in production from an error tracker or an alert,
and what shipped from a deploy tool. None of these know about the ticket that
caused or will fix the problem. This spec adds a **Production** view to each
project. It shows the project's errors, alerts, and deploys, read from the
tools the team already uses, and turns any of them into a ticket in one step.

Convoy observes delivery. It never deploys, rolls back, silences alerts, or
resolves errors. Those stay in the source tools, which remain the record.

## Decision

- **Integrate, don't monitor.** Convoy runs no agent, collector, or log
  store. It reads the observability tools a project already has.
- **Any platform.** Each kind of signal has a provider-neutral shape and an
  adapter per platform, like ticket sources. A project picks a provider for
  each kind it uses. Adding a platform means adding an adapter, not changing
  the view.
- **Read on open.** Lists and details are fetched when the page opens and
  cached for one minute. Convoy stores only the links between signals and
  tickets.
- **One action.** A signal's only action in Convoy is **Create ticket**.
  Everything else stays in the source, reached by **Open in the provider**.
- **Progressive disclosure.** The view shows only the tabs whose source is
  connected. An error opens on its stack trace; logs and tags sit in
  collapsed sections.

## Signals and providers

| Tab     | Shape                                                               | Providers, first                                           | Later                           |
| ------- | ------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------- |
| Errors  | Grouped exceptions with counts, a trend, and the latest stack trace | Sentry, and Sentry-compatible trackers such as GlitchTip   | Datadog Error Tracking, Rollbar |
| Alerts  | Firing alerts with severity, labels, and summary                    | Prometheus Alertmanager                                    | Grafana, Datadog monitors       |
| Deploys | Deploys per environment with status, revision, and author           | GitHub deployments (Vercel, Netlify, Render, Fly), Argo CD | GitLab environments             |

Logs are not a tab of their own. An error shows the logs its provider recorded
before it, and a later log provider (Loki, Datadog Logs) can add a log excerpt
to errors and alerts.

## Setup

A project administrator connects each source under the project's
**Integrations** settings, by picking a provider and filling its fields.
Credentials are server environment variables named in the form
(`CONVOY_<PROVIDER>_TOKEN_*`). They are never stored or shown.

- **Sentry:** host (default `https://sentry.io`), organization, projects, and
  a token with `event:read` and `project:read`.
- **Alertmanager:** base URL and an optional bearer token, plus label
  matchers that select the project's alerts, such as
  `namespace=~"erp.*"`.
- **GitHub deployments:** a repository on one of the organization's GitHub
  connections. No new credential.
- **Argo CD:** server URL, a token, and the applications that make up the
  project, each named by its environment (such as `erp-shared` as
  Production).

## Model

```ts
type ProductionSource = {
  id: string;
  organizationId: string;
  projectId: string;
  errors?: { provider: string; credentialEnv: string /* provider fields */ };
  alerts?: { provider: string /* provider fields */ };
  deploys?: { provider: string /* provider fields */ };
  revision: number;
};

type ProductionErrorLink = {
  id: string;
  projectId: string;
  issueId: string; // the provider's ID for the error or alert
  shortId: string;
  title: string;
  culprit: string;
  url: string;
  ticketId: number;
  createdAt: string;
};
```

## Errors

The list matches Sentry's Issues list: open errors, newest activity first,
with a 24-hour trend, last seen, event count, and user count. Filters are
environment and period. An error that has a ticket shows the ticket's key.

The detail shows the title and culprit, a summary line (events, users, last
seen, first seen and its release, environment), the latest event's stack trace
with in-app frames expanded, and collapsed **Logs before the error** and
**Tags**. A side column lists release, environment, and the linked ticket.

**Create ticket** creates a ticket on the project's board, in its first
column, with a title from the error, a description that names the exception,
culprit, counts and release, and a link to the source. The ticket shows a
**Production error** section, like its Pull requests section, with a link
out. Activity records the ticket's creation as usual. Creating a ticket for an
error that already has one opens the existing ticket.

## Alerts

The list matches Alertmanager's alert list: firing alerts grouped by name,
with severity, summary, the labels that tell them apart (namespace, pod,
service), and when they started. Silenced and inhibited alerts are hidden. An
alert opens its summary, description and labels, with **Create ticket** and
**Open in the provider**.

## Releases

Deploys are read as releases: one row per commit, named by its version tag when
the deploy ref is one, otherwise its short revision. A row shows the
environments the commit reached with each deploy's status (Ready, Building,
Failed, Inactive), the newest successful deploy of each environment marked
**current**, how many tickets it carried, and when it first left.

A row opens the release's **manifest**: its route through the environments in
order, the tickets aboard (pull requests merged since the release before it,
and any ticket a deploy's commit message or branch names), each with its pull
requests, the crew (the pull requests' authors), and **Copy as changelog**.

## Commands

- `saveProductionSource`, `deleteProductionSource`, `probeProductionSource`:
  project administrators.
- `productionErrors`, `productionError`, `productionAlerts`,
  `productionDeploys`, and `createTicketFromError`: people who can work on the
  project's tickets.

## Out of scope

Writing back to sources (resolve, silence, assign, comment), raw log search,
Inbox notifications for new errors or alerts, and starting deploys or
rollbacks.
