const text = (value, label, max) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`);
  if (value.trim().length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  return value.trim();
};

const slugPattern = /^[a-z0-9][a-z0-9_-]{0,99}$/i;

function credential(source) {
  const value = process.env[source.credentialEnv];
  if (!value) throw new Error(`Sentry credential ${source.credentialEnv} is unavailable.`);
  return value;
}

const slug = (value, label) => {
  if (!slugPattern.test(value ?? '')) throw new Error(`${label} must be a Sentry slug.`);
  return encodeURIComponent(value);
};

/** Sentry's last-24h buckets, newest last, as plain counts. */
const trend = (stats) => (stats?.['24h'] ?? []).map(([, count]) => Number(count) || 0);

const issue = (value) => ({
  id: String(value.id),
  shortId: value.shortId ?? '',
  title: value.title ?? value.metadata?.type ?? 'Error',
  culprit: value.culprit ?? '',
  url: value.permalink ?? '',
  status: value.status ?? 'unresolved',
  level: value.level ?? 'error',
  project: value.project?.slug ?? '',
  events: Number(value.count) || 0,
  users: Number(value.userCount) || 0,
  firstSeen: value.firstSeen,
  lastSeen: value.lastSeen,
  trend: trend(value.stats),
  firstRelease: value.firstRelease?.shortVersion ?? value.firstRelease?.version,
});

const frame = (value) => ({
  file: value.filename ?? value.absPath ?? value.module ?? '?',
  function: value.function ?? '',
  line: value.lineNo ?? undefined,
  inApp: Boolean(value.inApp),
  context: (value.context ?? []).map(([line, code]) => ({ line, code })),
});

/** The latest event's exceptions, breadcrumbs, and tags, in the shape the error page shows. */
const event = (value) => {
  const entry = (type) => value.entries?.find((item) => item.type === type)?.data;
  return {
    id: value.eventID ?? value.id,
    release:
      value.release?.shortVersion ??
      value.release?.version ??
      value.tags?.find((tag) => tag.key === 'release')?.value,
    environment: value.tags?.find((tag) => tag.key === 'environment')?.value,
    exceptions: (entry('exception')?.values ?? []).map((item) => ({
      type: item.type ?? 'Error',
      value: item.value ?? '',
      // Sentry lists frames oldest call first; the page shows the failing frame first.
      frames: (item.stacktrace?.frames ?? []).map(frame).reverse(),
    })),
    breadcrumbs: (entry('breadcrumbs')?.values ?? []).slice(-30).map((item) => ({
      timestamp: item.timestamp,
      category: item.category ?? item.type ?? '',
      level: item.level ?? 'info',
      message:
        item.message ??
        (item.data?.url
          ? `${item.data.method ?? ''} ${item.data.url} ${item.data.status_code ?? ''}`.trim()
          : ''),
    })),
    tags: (value.tags ?? []).map((tag) => ({ key: tag.key, value: tag.value })),
  };
};

/** Reads issues and events from Sentry's REST API with an auth token from the server environment. */
export function createSentryErrors({ fetcher = fetch } = {}) {
  async function request(source, path) {
    const host = new URL(source.host ?? 'https://sentry.io');
    const response = await fetcher(`${host.origin}/api/0${path}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${credential(source)}` },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) throw new Error('Sentry rejected the credential.');
    if (response.status === 403)
      throw new Error('The Sentry token cannot read that organization or project.');
    if (response.status === 404)
      throw new Error('Sentry could not find that organization, project, or issue.');
    if (!response.ok) throw new Error(`Sentry request failed (${response.status}).`);
    return response.json();
  }
  const organization = (source) =>
    `/organizations/${slug(source.organization, 'Sentry organization')}`;

  return {
    name: 'Sentry',
    /** Host, organization, projects, and the server variable that holds the auth token. */
    validate(input) {
      const host = new URL(text(input.host ?? 'https://sentry.io', 'Sentry host', 200));
      if (host.protocol !== 'https:') throw new Error('Sentry host must use https.');
      if (!/^CONVOY_SENTRY_TOKEN_[A-Z0-9_]{1,60}$/.test(input.credentialEnv ?? ''))
        throw new Error('Credential environment variable must start with CONVOY_SENTRY_TOKEN_.');
      if (!Array.isArray(input.projects) || !input.projects.length || input.projects.length > 20)
        throw new Error('List between 1 and 20 Sentry projects.');
      const value = {
        host: host.origin,
        organization: text(input.organization, 'Sentry organization', 100),
        projects: [
          ...new Set(input.projects.map((project) => text(project, 'Sentry project', 100))),
        ],
        credentialEnv: input.credentialEnv,
      };
      slug(value.organization, 'Sentry organization');
      for (const project of value.projects) slug(project, 'Sentry project');
      return value;
    },
    assertReady(source) {
      credential(source);
      slug(source.organization, 'Sentry organization');
      for (const project of source.projects) slug(project, 'Sentry project');
    },
    async probe(source) {
      for (const project of source.projects)
        await request(
          source,
          `/projects/${slug(source.organization, 'Sentry organization')}/${slug(project, 'Sentry project')}/`,
        );
      return { projectCount: source.projects.length };
    },
    /** Unresolved issues across the source's projects, most recently seen first. */
    async listIssues(source, { environment, period = '24h', limit = 25 } = {}) {
      if (!['1h', '24h', '7d', '14d'].includes(period))
        throw new Error('Period must be 1h, 24h, 7d or 14d.');
      const query = [
        'is:unresolved',
        `lastSeen:-${period}`,
        ...(environment ? [`environment:${JSON.stringify(String(environment))}`] : []),
      ].join(' ');
      const lists = await Promise.all(
        source.projects.map((project) =>
          request(
            source,
            `/projects/${slug(source.organization, 'Sentry organization')}/${slug(project, 'Sentry project')}/issues/?` +
              new URLSearchParams({
                query,
                statsPeriod: '24h',
                sort: 'date',
                limit: String(limit),
              }),
          ),
        ),
      );
      return lists
        .flat()
        .map(issue)
        .sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen))
        .slice(0, limit);
    },
    async getIssue(source, issueId) {
      if (!/^\d{1,20}$/.test(String(issueId))) throw new Error('Sentry issue ID must be a number.');
      const [value, latest] = await Promise.all([
        request(source, `${organization(source)}/issues/${issueId}/`),
        request(source, `${organization(source)}/issues/${issueId}/events/latest/`),
      ]);
      const found = issue(value);
      if (!source.projects.includes(found.project))
        throw new Error('Sentry could not find that organization, project, or issue.');
      return { ...found, event: event(latest) };
    },
  };
}
