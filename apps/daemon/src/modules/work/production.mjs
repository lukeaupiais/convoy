import { randomUUID } from 'node:crypto';

const commands = [
  'saveProductionSource',
  'deleteProductionSource',
  'probeProductionSource',
  'productionErrors',
  'productionError',
  'createTicketFromError',
];
const cacheMs = 60_000;

const text = (value, label, max) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`);
  if (value.trim().length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  return value.trim();
};

const count = (value, noun) => `${value} ${noun}${value === 1 ? '' : 's'}`;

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
export function createProduction({ state, save, errorSources, now = () => new Date() }) {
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
  const withTicket = (projectId, error) => {
    const link = linkFor(projectId, error.id);
    return link ? { ...error, ticketId: link.ticketId } : error;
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
      if (old && c.revision !== old.revision)
        throw new Error('Production settings changed somewhere else.');
      const value = {
        id: old?.id ?? randomUUID(),
        organizationId: project.organizationId,
        projectId: project.id,
        ...(c.errors ? { errors: errorSources.validate(c.errors) } : {}),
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
    if (c.action === 'probeProductionSource') return errorSources.probe(errorSource(c.projectId));
    if (c.action === 'productionErrors') {
      const environment = c.environment ? text(c.environment, 'Environment', 64) : undefined;
      const period = c.period ?? '24h';
      const errors = await cached(`errors:${c.projectId}:${environment ?? ''}:${period}`, () =>
        errorSources.listIssues(errorSource(c.projectId), { environment, period }),
      );
      return { errors: errors.map((error) => withTicket(c.projectId, error)) };
    }
    if (c.action === 'productionError')
      return withTicket(c.projectId, await issue(c.projectId, c.issueId));
    throw new Error('Unknown production command.');
  }

  return {
    commands,
    command,
    /**
     * The createTicket command for an error, or the ticket already made from it.
     * Work runs the command so the ticket gets the usual activity and board rules.
     */
    async ticketFromError(c) {
      const existing = linkFor(c.projectId, c.issueId);
      if (existing) return { ticketId: existing.ticketId };
      const error = await issue(c.projectId, c.issueId);
      const board = state.boards?.find((value) => value.projectIds?.includes(c.projectId));
      const title = `Fix ${error.title}`.slice(0, 200);
      return {
        error,
        command: {
          action: 'createTicket',
          projectId: c.projectId,
          requestId: `production-error-${error.id}`,
          title,
          description: ticketDescription(error),
          priority: 'High',
          label: 'Bug',
          ...(board ? { boardId: board.id, status: board.columns[0].value } : {}),
        },
      };
    },
    async linkError(projectId, error, ticket) {
      state.productionErrorLinks.push({
        id: randomUUID(),
        projectId,
        issueId: error.id,
        shortId: error.shortId,
        title: error.title,
        culprit: error.culprit,
        url: error.url,
        ticketId: ticket.id,
        createdAt: now().toISOString(),
      });
      await save();
    },
  };
}
