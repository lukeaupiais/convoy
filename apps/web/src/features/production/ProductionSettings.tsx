import { useState, type ReactNode } from 'react';
import {
  command,
  type ProductionAlertSettings,
  type ProductionDeploySettings,
  type ProductionErrorSettings,
  type ProductionSource,
  type RuntimeState,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { ListInput } from '../../shared/ui/ListInput';
import { Select } from '../../shared/ui/Select';

type Draft = {
  errors: '' | 'sentry';
  sentry: { host: string; organization: string; projects: string[]; credentialEnv: string };
  alerts: '' | 'alertmanager';
  alertmanager: { url: string; credentialEnv: string; matchers: string[] };
  deploys: '' | 'github' | 'argocd';
  github: { githubConnectionId: string; repository: string };
  argocd: { server: string; credentialEnv: string; applications: string[] };
};

/** `erp-shared=Production` pairs: an Argo CD application and the environment it deploys. */
const applications = (values: string[]) =>
  values.map((value) => {
    const [name, environment = ''] = value.split('=');
    return { name: name.trim(), environment: environment.trim() };
  });

function draftOf(source?: ProductionSource): Draft {
  const errors: ProductionErrorSettings | undefined = source?.errors;
  const alerts: ProductionAlertSettings | undefined = source?.alerts;
  const deploys: ProductionDeploySettings | undefined = source?.deploys;
  return {
    errors: errors ? 'sentry' : '',
    sentry: {
      host: errors?.host ?? 'https://sentry.io',
      organization: errors?.organization ?? '',
      projects: errors?.projects ?? [],
      credentialEnv: errors?.credentialEnv ?? 'CONVOY_SENTRY_TOKEN_MAIN',
    },
    alerts: alerts ? 'alertmanager' : '',
    alertmanager: {
      url: alerts?.url ?? '',
      credentialEnv: alerts?.credentialEnv ?? '',
      matchers: alerts?.matchers ?? [],
    },
    deploys: deploys?.provider ?? '',
    github: {
      githubConnectionId: deploys?.provider === 'github' ? deploys.githubConnectionId : '',
      repository: deploys?.provider === 'github' ? deploys.repository : '',
    },
    argocd: {
      server: deploys?.provider === 'argocd' ? deploys.server : '',
      credentialEnv:
        deploys?.provider === 'argocd' ? deploys.credentialEnv : 'CONVOY_ARGOCD_TOKEN_MAIN',
      applications:
        deploys?.provider === 'argocd'
          ? deploys.applications.map((item) => `${item.name}=${item.environment}`)
          : [],
    },
  };
}

/** Where a project's Production view reads errors, alerts and deploys from. Tokens stay on the server. */
export function ProductionSettings({
  state,
  projectId,
}: {
  state: RuntimeState;
  projectId: string;
}) {
  const source = state.productionSources?.find((value) => value.projectId === projectId);
  const [draft, setDraft] = useState(() => draftOf(source));
  const [pending, setPending] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const project = state.projects.find((value) => value.id === projectId);
  const connections = (state.githubConnections ?? []).filter(
    (value) => value.organizationId === project?.organizationId,
  );
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const field = <K extends 'sentry' | 'alertmanager' | 'github' | 'argocd'>(
    key: K,
    name: keyof Draft[K],
    value: unknown,
  ) => setDraft((current) => ({ ...current, [key]: { ...current[key], [name]: value } }));
  async function run(action: string, work: () => Promise<string>) {
    setPending(action);
    setMessage('');
    setError('');
    try {
      setMessage(await work());
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending('');
    }
  }
  const save = () =>
    run('save', async () => {
      if (!draft.errors && !draft.alerts && !draft.deploys) {
        if (source)
          await command('deleteProductionSource', { projectId, revision: source.revision });
        return 'Production sources removed.';
      }
      await command('saveProductionSource', {
        projectId,
        ...(source ? { revision: source.revision } : {}),
        ...(draft.errors ? { errors: { provider: 'sentry', ...draft.sentry } } : {}),
        ...(draft.alerts
          ? {
              alerts: {
                provider: 'alertmanager',
                url: draft.alertmanager.url,
                matchers: draft.alertmanager.matchers,
                ...(draft.alertmanager.credentialEnv
                  ? { credentialEnv: draft.alertmanager.credentialEnv }
                  : {}),
              },
            }
          : {}),
        ...(draft.deploys === 'github' ? { deploys: { provider: 'github', ...draft.github } } : {}),
        ...(draft.deploys === 'argocd'
          ? {
              deploys: {
                provider: 'argocd',
                server: draft.argocd.server,
                credentialEnv: draft.argocd.credentialEnv,
                applications: applications(draft.argocd.applications),
              },
            }
          : {}),
      });
      return 'Saved. Production now shows in the project sidebar.';
    });
  const repositories =
    connections.find((value) => value.id === draft.github.githubConnectionId)?.repositories ?? [];
  return (
    <form
      className="production-settings"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="settings-hint">
        Convoy reads these tools and never changes them. Each token is a server environment
        variable, never stored.
      </p>
      <div className="settings-rows">
        <Row label="Errors">
          <Select
            aria-label="Error tracker"
            value={draft.errors}
            onChange={(e) => set('errors', e.target.value as Draft['errors'])}
          >
            <option value="">None</option>
            <option value="sentry">Sentry or GlitchTip</option>
          </Select>
        </Row>
        {draft.errors === 'sentry' && (
          <>
            <Row label="Host">
              {' '}
              <input
                value={draft.sentry.host}
                onChange={(e) => field('sentry', 'host', e.target.value)}
              />
            </Row>
            <Row label="Organization">
              {' '}
              <input
                required
                value={draft.sentry.organization}
                onChange={(e) => field('sentry', 'organization', e.target.value)}
              />
            </Row>
            <Row label="Projects">
              {' '}
              <ListInput
                required
                value={draft.sentry.projects}
                onChange={(value) => field('sentry', 'projects', value)}
                placeholder="web, api"
              />
            </Row>
            <Row
              label="Token variable"
              hint="Holds an auth token with event:read and project:read."
            >
              {' '}
              <input
                required
                value={draft.sentry.credentialEnv}
                onChange={(e) => field('sentry', 'credentialEnv', e.target.value)}
              />
            </Row>
          </>
        )}
        <Row label="Alerts">
          <Select
            aria-label="Alert source"
            value={draft.alerts}
            onChange={(e) => set('alerts', e.target.value as Draft['alerts'])}
          >
            <option value="">None</option>
            <option value="alertmanager">Prometheus Alertmanager</option>
          </Select>
        </Row>
        {draft.alerts === 'alertmanager' && (
          <>
            <Row label="URL">
              {' '}
              <input
                required
                value={draft.alertmanager.url}
                onChange={(e) => field('alertmanager', 'url', e.target.value)}
                placeholder="http://alertmanager:9093"
              />
            </Row>
            <Row
              label="Label matchers"
              hint="Only alerts that match every matcher show. Leave empty for all."
            >
              {' '}
              <ListInput
                value={draft.alertmanager.matchers}
                onChange={(value) => field('alertmanager', 'matchers', value)}
                placeholder='namespace=~"app.*"'
              />
            </Row>
            <Row label="Token variable (optional)">
              {' '}
              <input
                value={draft.alertmanager.credentialEnv}
                onChange={(e) => field('alertmanager', 'credentialEnv', e.target.value)}
                placeholder="CONVOY_ALERTMANAGER_TOKEN_MAIN"
              />
            </Row>
          </>
        )}
        <Row label="Deploys">
          <Select
            aria-label="Deploy source"
            value={draft.deploys}
            onChange={(e) => set('deploys', e.target.value as Draft['deploys'])}
          >
            <option value="">None</option>
            <option value="github">GitHub deployments (Vercel, Netlify, Render, Fly)</option>
            <option value="argocd">Argo CD</option>
          </Select>
        </Row>
        {draft.deploys === 'github' && (
          <>
            <Row label="GitHub connection">
              {' '}
              <Select
                required
                value={draft.github.githubConnectionId}
                onChange={(e) => field('github', 'githubConnectionId', e.target.value)}
              >
                <option value="">Choose a connection</option>
                {connections.map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.name}
                  </option>
                ))}
              </Select>
            </Row>
            <Row label="Repository">
              {' '}
              <Select
                required
                value={draft.github.repository}
                onChange={(e) => field('github', 'repository', e.target.value)}
              >
                <option value="">Choose a repository</option>
                {repositories.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </Select>
            </Row>
          </>
        )}
        {draft.deploys === 'argocd' && (
          <>
            <Row label="Server">
              {' '}
              <input
                required
                value={draft.argocd.server}
                onChange={(e) => field('argocd', 'server', e.target.value)}
                placeholder="https://argocd.example.com"
              />
            </Row>
            <Row
              label="Applications"
              hint="Each Argo CD application and the environment it deploys."
            >
              {' '}
              <ListInput
                required
                value={draft.argocd.applications}
                onChange={(value) => field('argocd', 'applications', value)}
                placeholder="app-prod=Production, app-staging=Staging"
              />
            </Row>
            <Row
              label="Token variable"
              hint="Holds an Argo CD token that can read these applications."
            >
              {' '}
              <input
                required
                value={draft.argocd.credentialEnv}
                onChange={(e) => field('argocd', 'credentialEnv', e.target.value)}
              />
            </Row>
          </>
        )}
      </div>
      <div className="production-settings-actions">
        <button className="primary" disabled={!!pending}>
          {pending === 'save' ? 'Saving…' : 'Save'}
        </button>
        {source && (
          <button
            type="button"
            className="secondary"
            disabled={!!pending}
            onClick={() =>
              void run('test', async () => {
                const result = (await command('probeProductionSource', { projectId })).result;
                return `Connected: ${Object.keys(result).join(', ')}.`;
              })
            }
          >
            {pending === 'test' ? 'Testing…' : 'Test'}
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

/** One setting: its name on the left, the control and any hint on the right, as on General. */
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="settings-row">
      <span>{label}</span>
      <span className="settings-row-value">
        {children}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}
