/**
 * Alerting tools behind one interface, so the Alerts view reads Alertmanager or
 * a later provider (Grafana, Datadog monitors) the same way.
 */
export function createAlertSources(adapters) {
  function adapter(settings) {
    const value = Object.hasOwn(adapters, settings?.provider ?? '')
      ? adapters[settings.provider]
      : undefined;
    if (!value) throw new Error(`Alert source ${settings?.provider ?? 'unknown'} is unavailable.`);
    return value;
  }
  return {
    providers: Object.keys(adapters),
    validate(input) {
      return { ...adapter(input).validate(input), provider: input.provider };
    },
    probe(settings) {
      return adapter(settings).probe(settings);
    },
    async listAlerts(settings) {
      const source = adapter(settings).name;
      return (await adapter(settings).listAlerts(settings)).map((alert) => ({ ...alert, source }));
    },
  };
}

const matcherPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(=|!=|=~|!~)"[^"\n]{0,200}"$/;
// Labels every alert has, or that only repeat the alert's name; the list shows the rest.
const commonLabels = new Set([
  'alertname',
  'severity',
  'prometheus',
  'job',
  'endpoint',
  'service',
  'container',
  'instance',
]);

/** Firing alerts from Prometheus Alertmanager's v2 API, narrowed by label matchers. */
export function createAlertmanagerAlerts({ fetcher = fetch } = {}) {
  async function request(settings, path) {
    const token = settings.credentialEnv ? process.env[settings.credentialEnv] : undefined;
    if (settings.credentialEnv && !token)
      throw new Error(`Alertmanager credential ${settings.credentialEnv} is unavailable.`);
    const response = await fetcher(`${settings.url}/api/v2${path}`, {
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401 || response.status === 403)
      throw new Error('Alertmanager rejected the credential.');
    if (!response.ok) throw new Error(`Alertmanager request failed (${response.status}).`);
    return response.json();
  }
  return {
    name: 'Alertmanager',
    /** Base URL, an optional CONVOY_ALERTMANAGER_TOKEN_* variable, and matchers such as namespace=~"erp.*". */
    validate(input) {
      const url = new URL(String(input.url ?? ''));
      if (!['https:', 'http:'].includes(url.protocol))
        throw new Error('Alertmanager URL must use http or https.');
      if (
        input.credentialEnv !== undefined &&
        !/^CONVOY_ALERTMANAGER_TOKEN_[A-Z0-9_]{1,60}$/.test(input.credentialEnv)
      )
        throw new Error(
          'Credential environment variable must start with CONVOY_ALERTMANAGER_TOKEN_.',
        );
      const matchers = input.matchers ?? [];
      if (!Array.isArray(matchers) || matchers.length > 10)
        throw new Error('List up to 10 label matchers.');
      for (const matcher of matchers)
        if (!matcherPattern.test(matcher))
          throw new Error(`${matcher} must look like label="value" or label=~"regex".`);
      return {
        url: `${url.origin}${url.pathname.replace(/\/$/, '')}`,
        ...(input.credentialEnv ? { credentialEnv: input.credentialEnv } : {}),
        matchers,
      };
    },
    async probe(settings) {
      const status = await request(settings, '/status');
      return { version: status.versionInfo?.version ?? '' };
    },
    async listAlerts(settings) {
      const query = new URLSearchParams({ active: 'true', silenced: 'false', inhibited: 'false' });
      for (const matcher of settings.matchers) query.append('filter', matcher);
      const alerts = await request(settings, `/alerts?${query}`);
      if (!Array.isArray(alerts)) throw new Error('Alertmanager returned no alert list.');
      return alerts.map((alert) => {
        const labels = alert.labels ?? {};
        return {
          id: alert.fingerprint,
          name: labels.alertname ?? 'Alert',
          severity: labels.severity ?? 'none',
          summary: alert.annotations?.summary ?? '',
          description: alert.annotations?.description ?? '',
          labels: Object.entries(labels)
            .filter(([key]) => !commonLabels.has(key))
            .map(([key, value]) => ({ key, value })),
          startsAt: alert.startsAt,
          url: alert.generatorURL || `${settings.url}/#/alerts`,
        };
      });
    },
  };
}
