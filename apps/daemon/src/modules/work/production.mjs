import { randomUUID } from 'node:crypto';
import { linkedTicketId } from './pull-requests.mjs';

const commands = [
  'saveProductionSource',
  'deleteProductionSource',
  'probeProductionSource',
  'productionErrors',
  'productionError',
  'createTicketFromError',
  'productionDeploys',
  'productionAlerts',
  'createTicketFromAlert',
];
const cacheMs = 60_000;

const text = (value, label, max) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`);
  if (value.trim().length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  return value.trim();
};

/** Marks the newest ready deploy of each environment, and links ticket keys in the commit or branch. */
function markCurrent(deploys) {
  const seen = new Set();
  return [...deploys]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((deploy) => {
      const current = deploy.state === 'ready' && !seen.has(deploy.environment);
      if (current) seen.add(deploy.environment);
      const ticketId = linkedTicketId({ branch: deploy.ref, title: deploy.message });
      return { ...deploy, current, ...(ticketId !== undefined ? { ticketId } : {}) };
    });
}

const count = (value, noun) => `${value} ${noun}${value === 1 ? '' : 's'}`;

/** What a ticket made from an error says and links to. */
function errorSignal(error) {
  return {
    shortId: error.shortId,
    title: error.title,
    culprit: error.culprit,
    url: error.url,
    description: ticketDescription(error),
  };
}

/** What a ticket made from a firing alert says and links to. */
function alertSignal(alert) {
  if (!alert) throw new Error('That alert is no longer firing.');
  const title = alert.summary ? `${alert.name}: ${alert.summary}` : alert.name;
  const labels = alert.labels.map((label) => `${label.key}=${label.value}`).join(', ');
  return {
    shortId: alert.name,
    title,
    culprit: labels,
    url: alert.url,
    description: [
      `Firing alert from ${alert.source}: \`${alert.name}\` (${alert.severity}), since ${alert.startsAt}.`,
      ...(alert.description ? ['', alert.description] : []),
      ...(labels ? ['', `Labels: ${labels}`] : []),
      '',
      `[Open in ${alert.source}](${alert.url})`,
    ].join('\n'),
  };
}

/** The description a ticket made from an error starts with. */
function ticketDescription(error) {
  const exception = error.event?.exceptions?.[0];
  const top = exception?.frames?.find((frame) => frame.inApp) ?? exception?.frames?.[0];
  const where = top
    ? ` in \`${top.file}\`${top.line ? ` line ${top.line}` : ''}`
    : error.culprit
      ? ` in \`${error.culprit}\``
      : '';
  const release = error.firstRelease ? ` since release ${error.firstRelease}` : '';
  return [
    `Production error from ${error.source}: \`${error.title}\`${where}.`,
    `${count(error.events, 'event')}, ${count(error.users, 'user')}${release}.`,
    '',
    `[${error.shortId || `Open in ${error.source}`}](${error.url})`,
  ].join('\n');
}

/**
 * Production feedback for a project: errors read on demand from whichever error
 * tracker the project uses. The tracker stays the record; Convoy keeps only which
 * ticket was made from which error.
 */
export function createProduction({
  state,
  save,
  errorSources,
  deploySources,
  alertSources,
  now = () => new Date(),
}) {
  state.productionSources ??= [];
  state.productionErrorLinks ??= [];
  const cache = new Map();
  const cached = async (key, load) => {
    const hit = cache.get(key);
    if (hit && now().getTime() - hit.at < cacheMs) return hit.value;
    const value = await load();
    cache.set(key, { at: now().getTime(), value });
    return value;
  };
  const sourceFor = (projectId) =>
    state.productionSources.find((value) => value.projectId === projectId);
  const errorSource = (projectId) => {
    const source = sourceFor(projectId)?.errors;
    if (!source) throw new Error('Connect an error tracker to this project first.');
    if (!errorSources) throw new Error('Error sources are unavailable in this runtime.');
    return source;
  };
  const linkFor = (projectId, issueId) =>
    state.productionErrorLinks.find(
      (value) => value.projectId === projectId && value.issueId === String(issueId),
    );
  // Alert links are keyed apart from error IDs, which are only unique per provider.
  const linkKey = (kind, id) => (kind === 'alert' ? `alert:${id}` : String(id));
  const withTicket = (projectId, signal, kind = 'error') => {
    const link = linkFor(projectId, linkKey(kind, signal.id));
    return link ? { ...signal, ticketId: link.ticketId } : signal;
  };
  const alerts = (projectId) => {
    const settings = sourceFor(projectId)?.alerts;
    if (!settings) throw new Error('Connect an alert source first.');
    return cached(`alerts:${projectId}`, () => alertSources.listAlerts(settings));
  };
  const issue = (projectId, issueId) =>
    cached(`issue:${projectId}:${issueId}`, () =>
      errorSources.getIssue(errorSource(projectId), String(issueId)),
    );

  async function command(c) {
    if (c.action === 'saveProductionSource') {
      const project = state.projects?.find((value) => value.id === c.projectId);
      if (!project) throw new Error('Project not found.');
      const old = sourceFor(c.projectId);
      if (!c.errors && !c.deploys && !c.alerts)
        throw new Error('Connect an error tracker, an alert source, or a deploy source.');
      if (old && c.revision !== old.revision)
        throw new Error('Production settings changed somewhere else.');
      const value = {
        id: old?.id ?? randomUUID(),
        organizationId: project.organizationId,
        projectId: project.id,
        ...(c.errors ? { errors: errorSources.validate(c.errors) } : {}),
        ...(c.alerts ? { alerts: alertSources.validate(c.alerts) } : {}),
        ...(c.deploys
          ? {
              deploys: deploySources.validate(c.deploys, {
                state,
                organizationId: project.organizationId,
              }),
            }
          : {}),
        revision: (old?.revision ?? 0) + 1,
      };
      if (value.errors) errorSources.assertReady(value.errors);
      if (old) {
        for (const key of Object.keys(old)) delete old[key];
        Object.assign(old, value);
      } else state.productionSources.push(value);
      cache.clear();
      await save();
      return value;
    }
    if (c.action === 'deleteProductionSource') {
      const source = sourceFor(c.projectId);
      if (!source) throw new Error('Production settings not found.');
      if (c.revision !== source.revision)
        throw new Error('Production settings changed somewhere else.');
      state.productionSources = state.productionSources.filter((value) => value !== source);
      cache.clear();
      await save();
      return { projectId: c.projectId, deleted: true };
    }
    if (c.action === 'probeProductionSource') {
      const source = sourceFor(c.projectId);
      if (!source) throw new Error('Production settings not found.');
      return {
        ...(source.errors ? { errors: await errorSources.probe(source.errors) } : {}),
        ...(source.alerts ? { alerts: await alertSources.probe(source.alerts) } : {}),
        ...(source.deploys
          ? { deploys: await deploySources.probe(source.deploys, { state }) }
          : {}),
      };
    }
    if (c.action === 'productionErrors') {
      const environment = c.environment ? text(c.environment, 'Environment', 64) : undefined;
      const period = c.period ?? '24h';
      const errors = await cached(`errors:${c.projectId}:${environment ?? ''}:${period}`, () =>
        errorSources.listIssues(errorSource(c.projectId), { environment, period }),
      );
      return { errors: errors.map((error) => withTicket(c.projectId, error)) };
    }
    if (c.action === 'productionDeploys') {
      const settings = sourceFor(c.projectId)?.deploys;
      if (!settings) throw new Error('Connect a deploy source first.');
      const deploys = await cached(`deploys:${c.projectId}`, () =>
        deploySources.listDeploys(settings, { state }),
      );
      return { deploys: markCurrent(deploys) };
    }
    if (c.action === 'productionAlerts')
      return {
        alerts: (await alerts(c.projectId)).map((alert) => withTicket(c.projectId, alert, 'alert')),
      };
    if (c.action === 'productionAlerts')
      return {
        alerts: (await alerts(c.projectId)).map((alert) => withTicket(c.projectId, alert, 'alert')),
      };
    if (c.action === 'productionError')
      return withTicket(c.projectId, await issue(c.projectId, c.issueId));
    throw new Error('Unknown production command.');
  }

  return {
    commands,
    command,
    /**
     * The createTicket command for an error or alert, or the ticket already made
     * from it. Work runs the command so the ticket gets the usual activity and board rules.
     */
    async ticketFromSignal(c) {
      const kind = c.action === 'createTicketFromAlert' ? 'alert' : 'error';
      const key = linkKey(kind, kind === 'alert' ? c.alertId : c.issueId);
      const existing = linkFor(c.projectId, key);
      if (existing) return { ticketId: existing.ticketId };
      const signal =
        kind === 'alert'
          ? alertSignal((await alerts(c.projectId)).find((alert) => alert.id === c.alertId))
          : errorSignal(await issue(c.projectId, c.issueId));
      const board = state.boards?.find((value) => value.projectIds?.includes(c.projectId));
      return {
        link: {
          projectId: c.projectId,
          issueId: key,
          kind,
          shortId: signal.shortId,
          title: signal.title,
          culprit: signal.culprit,
          url: signal.url,
        },
        command: {
          action: 'createTicket',
          projectId: c.projectId,
          requestId: `production-${kind}-${key.replace(/[^\w-]/g, '-')}`.slice(0, 100),
          title: `Fix ${signal.title}`.slice(0, 200),
          description: signal.description,
          priority: 'High',
          label: 'Bug',
          ...(board ? { boardId: board.id, status: board.columns[0].value } : {}),
        },
      };
    },
    async linkSignal(link, ticket) {
      state.productionErrorLinks.push({
        id: randomUUID(),
        ...link,
        ticketId: ticket.id,
        createdAt: now().toISOString(),
      });
      await save();
    },
  };
}
