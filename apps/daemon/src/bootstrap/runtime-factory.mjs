import { createPersistence } from '../adapters/persistence/index.mjs';
import { createRuntime as createControlPlaneRuntime } from '../control-plane/runtime.mjs';
import { initialControlPlaneState } from '../control-plane/state-schema.mjs';
import { createLinearTickets } from '../adapters/linear-tickets.mjs';
import { createClickupTasks } from '../adapters/clickup-tasks.mjs';
import { createGithubIssues } from '../adapters/github-issues.mjs';
import { createCustomTicketSource } from '../adapters/custom-ticket-source.mjs';
import { createTicketSources } from '../adapters/ticket-sources.mjs';
import { createGithubPullRequests } from '../adapters/github-pull-requests.mjs';
import { createErrorSources } from '../adapters/error-sources.mjs';
import { createDeploySources, createGithubDeployments } from '../adapters/deploy-sources.mjs';
import { createArgoCdDeploys } from '../adapters/argocd-deploys.mjs';
import { createAlertSources, createAlertmanagerAlerts } from '../adapters/alert-sources.mjs';
import { createSentryErrors } from '../adapters/sentry-errors.mjs';

/**
 * Filesystem composition for production, tests, and smoke scripts.
 * The control plane itself receives ports and knows nothing about paths.
 */
export async function createRuntime({
  directory,
  legacyDirectory,
  persistenceBackend,
  databaseUrl,
  importLegacy,
  onPersistenceFailure,
  onStartupPhase = () => {},
  ...dependencies
}) {
  if (!directory) throw new Error('A runtime state directory is required.');
  onStartupPhase('Loading persisted runtime');
  const persistence = await createPersistence({
    directory,
    legacyDirectory,
    initialState: initialControlPlaneState(),
    backend: persistenceBackend,
    databaseUrl,
    importLegacy,
    onFatal: onPersistenceFailure,
    onStartupPhase,
  });
  const externalTickets = createTicketSources({
    linear: createLinearTickets(),
    clickup: createClickupTasks(),
    'github-issues': createGithubIssues(),
    'custom-http': createCustomTicketSource({
      allowedPrivateOrigins: (process.env.CONVOY_TICKET_SOURCE_PRIVATE_ORIGINS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    }),
  });
  onStartupPhase('Initializing control plane');
  const github = dependencies.github ?? createGithubPullRequests();
  return createControlPlaneRuntime({
    externalTickets,
    github,
    errorSources: createErrorSources({ sentry: createSentryErrors() }),
    alertSources: createAlertSources({ alertmanager: createAlertmanagerAlerts() }),
    deploySources: createDeploySources({
      github: createGithubDeployments(github),
      argocd: createArgoCdDeploys(),
    }),
    ...dependencies,
    persistence,
  });
}
