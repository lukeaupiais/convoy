const namePattern = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;

function credential(settings) {
  const value = process.env[settings.credentialEnv];
  if (!value) throw new Error(`Argo CD credential ${settings.credentialEnv} is unavailable.`);
  return value;
}

/** Argo CD's operation phases in the words a deploy list uses. */
const phaseState = (phase) =>
  ({ Running: 'building', Terminating: 'building', Failed: 'failed', Error: 'failed' })[phase];

/**
 * Deploys read from Argo CD: each application's sync history is its deploys, and
 * a sync in progress or failed shows on top. Each application is one environment.
 */
export function createArgoCdDeploys({ fetcher = fetch } = {}) {
  // Revision metadata never changes, so each is fetched once.
  const revisions = new Map();
  async function request(settings, path) {
    const response = await fetcher(`${settings.server}/api/v1${path}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${credential(settings)}` },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401 || response.status === 403)
      throw new Error('Argo CD rejected the credential.');
    if (response.status === 404) throw new Error('Argo CD could not find that application.');
    if (!response.ok) throw new Error(`Argo CD request failed (${response.status}).`);
    return response.json();
  }
  async function revision(settings, application, sha) {
    const key = `${application}@${sha}`;
    if (revisions.size > 500) revisions.clear();
    if (!revisions.has(key))
      revisions.set(
        key,
        await request(
          settings,
          `/applications/${encodeURIComponent(application)}/revisions/${encodeURIComponent(sha)}/metadata`,
        ).catch(() => ({})),
      );
    return revisions.get(key);
  }
  async function deploysOf(settings, { name, environment }) {
    const app = await request(settings, `/applications/${encodeURIComponent(name)}`);
    const url = `${settings.server}/applications/${encodeURIComponent(app.metadata?.namespace ?? 'argocd')}/${encodeURIComponent(name)}`;
    const history = [...(app.status?.history ?? [])].reverse().slice(0, 10);
    const operation = app.status?.operationState;
    const pending = phaseState(operation?.phase)
      ? [
          {
            id: `op-${operation.startedAt}`,
            sha: operation.syncResult?.revision ?? operation.operation?.sync?.revision ?? '',
            at: operation.startedAt,
            by: operation.operation?.initiatedBy,
            state: phaseState(operation.phase),
          },
        ]
      : [];
    const entries = [
      ...pending,
      ...history.map((item) => ({
        id: String(item.id),
        sha: item.revision ?? '',
        at: item.deployedAt,
        by: item.initiatedBy,
        state: 'ready',
      })),
    ];
    return Promise.all(
      entries.map(async (entry) => {
        const meta = entry.sha ? await revision(settings, name, entry.sha) : {};
        return {
          id: `${name}:${entry.id}`,
          environment,
          state: entry.state,
          sha: entry.sha,
          ref: name,
          message: (meta.message ?? '').split('\n')[0].slice(0, 200),
          author: entry.by?.automated
            ? 'Argo CD'
            : (entry.by?.username ?? meta.author?.replace(/\s*<[^>]*>$/, '') ?? 'unknown'),
          url,
          environmentUrl: '',
          createdAt: entry.at,
        };
      }),
    );
  }
  return {
    name: 'Argo CD',
    /** Server URL, the CONVOY_ARGOCD_TOKEN_* variable, and each application with its environment name. */
    validate(input) {
      const server = new URL(String(input.server ?? ''));
      if (server.protocol !== 'https:') throw new Error('Argo CD server must use https.');
      if (!/^CONVOY_ARGOCD_TOKEN_[A-Z0-9_]{1,60}$/.test(input.credentialEnv ?? ''))
        throw new Error('Credential environment variable must start with CONVOY_ARGOCD_TOKEN_.');
      if (
        !Array.isArray(input.applications) ||
        !input.applications.length ||
        input.applications.length > 20
      )
        throw new Error('List between 1 and 20 Argo CD applications.');
      const applications = input.applications.map((item) => {
        if (!namePattern.test(item?.name ?? ''))
          throw new Error(`${item?.name ?? 'An application'} is not an Argo CD application name.`);
        const environment = String(item.environment ?? '').trim();
        if (!environment || environment.length > 64)
          throw new Error(`Name the environment for ${item.name}.`);
        return { name: item.name, environment };
      });
      return { server: server.origin, credentialEnv: input.credentialEnv, applications };
    },
    async probe(settings) {
      for (const item of settings.applications)
        await request(settings, `/applications/${encodeURIComponent(item.name)}`);
      return { ok: true };
    },
    async listDeploys(settings) {
      return (
        await Promise.all(settings.applications.map((item) => deploysOf(settings, item)))
      ).flat();
    },
  };
}
