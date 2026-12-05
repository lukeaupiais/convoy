import { randomUUID } from 'node:crypto';

const commands = [
  'saveGithubConnection',
  'deleteGithubConnection',
  'probeGithubConnection',
  'syncGithubConnection',
  'linkPullRequest',
  'unlinkPullRequest',
  'pullRequestDiff',
  'reviewPullRequest',
  'setAutoMerge',
];
const pollMinutes = 5;
/** How many times an agent may try to fix a pull request's checks before Convoy stops and asks you. */
export const MAX_FIX_ATTEMPTS = 3;

/**
 * What "Fix CI and merge" does next for a watched pull request, from its last synced state:
 * merge once every check passed, fix the failed checks of a new head, or wait.
 */
export function autoMergeStep(pull) {
  const watch = pull.autoMerge;
  if (!watch || ['merged', 'stopped'].includes(watch.status)) return { kind: 'none' };
  if (pull.state === 'merged') return { kind: 'merged' };
  if (pull.state === 'closed') return { kind: 'stop', message: 'The pull request was closed.' };
  if (watch.status === 'fixing') return { kind: 'wait' };
  const latest = new Map();
  for (const review of pull.reviews ?? []) if (review.state !== 'commented') latest.set(review.login, review.state);
  if ([...latest.values()].includes('changes_requested'))
    return { kind: 'stop', message: 'Someone requested changes. Look at their review first.' };
  const failed = pull.checks.filter((check) => check.state === 'failed');
  if (failed.length) {
    if (watch.attempts.some((attempt) => attempt.sha === pull.headSha) || watch.attempts.length >= MAX_FIX_ATTEMPTS)
      return {
        kind: 'stop',
        message: `Checks still fail after ${watch.attempts.length} ${watch.attempts.length === 1 ? 'fix' : 'fixes'}.`,
      };
    return { kind: 'fix', checks: failed };
  }
  if (!pull.checks.length || pull.checks.some((check) => check.state === 'pending')) return { kind: 'wait' };
  if (pull.draft) return { kind: 'wait', message: 'It’s a draft. Mark it ready for review on GitHub to merge.' };
  return { kind: 'merge' };
}

/** Finds the ticket a pull request belongs to from a `CVY-16` style ID in its branch or title. */
export function linkedTicketId(pull) {
  for (const text of [pull.branch, pull.title]) {
    const match = /(?:^|[^a-z0-9])cvy-(\d+)(?![0-9])/i.exec(text ?? '');
    if (match) return Number(match[1]);
  }
  return undefined;
}

const text = (value, label, max) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`);
  if (value.trim().length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  return value.trim();
};

/**
 * GitHub pull requests linked to tickets. GitHub stays the record: Convoy keeps
 * the last synced state of each linked pull request and posts reviews to GitHub.
 */
export function createPullRequests({ state, save, github, now = () => new Date() }) {
  state.githubConnections ??= [];
  state.pullRequests ??= [];
  const connection = (id) => {
    const value = state.githubConnections.find((item) => item.id === id);
    if (!value) throw new Error('GitHub connection not found.');
    return value;
  };
  const link = (id) => {
    const value = state.pullRequests.find((item) => item.id === id);
    if (!value) throw new Error('Pull request link not found.');
    return value;
  };
  const ready = () => {
    if (!github) throw new Error('GitHub is unavailable in this runtime.');
    return github;
  };
  const organizationOf = (ticketId) => {
    const ticket = state.tickets?.find((value) => value.id === ticketId);
    return ticket && state.projects?.find((project) => project.id === ticket.projectId)?.organizationId;
  };

  function store(source, pull, ticketId, linkedBy) {
    const existing = state.pullRequests.find(
      (value) => value.connectionId === source.id && value.repository === pull.repository && value.number === pull.number,
    );
    const value = {
      id: existing?.id ?? randomUUID(),
      connectionId: source.id,
      ticketId,
      linkedBy,
      ...pull,
      checks: pull.checks ?? existing?.checks ?? [],
      reviews: pull.reviews ?? existing?.reviews ?? [],
      ...(existing?.autoMerge ? { autoMerge: existing.autoMerge } : {}),
      syncedAt: now().toISOString(),
    };
    if (existing) Object.assign(existing, value);
    else state.pullRequests.push(value);
    return existing ?? value;
  }

  /** Reads recent pull requests and refreshes every linked one that is still open. */
  async function sync(source) {
    const client = ready();
    try {
      // Whose reviews are requested: the token's own account.
      source.login = await client.viewer(source);
      const seen = new Set();
      for (const repository of source.repositories) {
        for (const pull of await client.listPullRequests(source, repository)) {
          const existing = state.pullRequests.find(
            (value) => value.connectionId === source.id && value.repository === repository && value.number === pull.number,
          );
          const byId = linkedTicketId(pull);
          const ticketId =
            existing?.linkedBy === 'hand'
              ? existing.ticketId
              : byId !== undefined && organizationOf(byId) === source.organizationId
                ? byId
                : undefined;
          if (ticketId === undefined) continue;
          seen.add(`${repository}#${pull.number}`);
          const changed = !existing || existing.updatedAt !== pull.updatedAt || existing.headSha !== pull.headSha;
          const details = pull.state === 'open' || changed ? await client.getPullRequest(source, repository, pull.number) : pull;
          store(source, details, ticketId, existing?.linkedBy ?? 'id');
        }
      }
      for (const value of state.pullRequests) {
        if (value.connectionId !== source.id || value.state !== 'open' || seen.has(`${value.repository}#${value.number}`)) continue;
        store(source, await client.getPullRequest(source, value.repository, value.number), value.ticketId, value.linkedBy);
      }
      source.lastSyncedAt = now().toISOString();
      delete source.lastError;
    } catch (error) {
      source.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      source.lastAttemptAt = now().toISOString();
      await save();
    }
  }

  /** Reads one linked pull request from GitHub again. */
  async function refresh(value) {
    const source = connection(value.connectionId);
    store(source, await ready().getPullRequest(source, value.repository, value.number), value.ticketId, value.linkedBy);
    await save();
    return value;
  }

  async function command(c, context = {}) {
    if (c.action === 'saveGithubConnection') {
      const old = c.id ? connection(c.id) : null;
      if (old && c.revision !== old.revision) throw new Error('GitHub connection changed somewhere else.');
      if (old && old.organizationId !== c.organizationId) throw new Error('Connection organization cannot change.');
      if (!/^CONVOY_GITHUB_TOKEN_[A-Z0-9_]{1,60}$/.test(c.credentialEnv ?? ''))
        throw new Error('Credential environment variable must start with CONVOY_GITHUB_TOKEN_.');
      if (!Array.isArray(c.repositories) || !c.repositories.length || c.repositories.length > 50)
        throw new Error('List between 1 and 50 repositories.');
      const repositories = [...new Set(c.repositories.map((value) => text(value, 'Repository', 200)))];
      for (const repository of repositories)
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error(`${repository} must look like owner/name.`);
      if (c.enabled !== undefined && typeof c.enabled !== 'boolean') throw new Error('Connection enabled must be a boolean.');
      const value = {
        id: old?.id ?? randomUUID(),
        organizationId: c.organizationId,
        name: text(c.name, 'Connection name', 100),
        repositories,
        credentialEnv: c.credentialEnv,
        enabled: c.enabled ?? old?.enabled ?? true,
        revision: (old?.revision ?? 0) + 1,
      };
      if (old) Object.assign(old, value);
      else state.githubConnections.push(value);
      await save();
      return value;
    }
    if (c.action === 'deleteGithubConnection') {
      const source = connection(c.id);
      if (c.revision !== source.revision) throw new Error('GitHub connection changed somewhere else.');
      if (state.pullRequests.some((value) => value.connectionId === source.id))
        throw new Error('This connection has linked pull requests. Turn it off instead.');
      state.githubConnections = state.githubConnections.filter((value) => value.id !== source.id);
      await save();
      return { id: source.id, deleted: true };
    }
    if (c.action === 'probeGithubConnection') {
      const source = connection(c.id);
      return ready().probe(source);
    }
    if (c.action === 'syncGithubConnection') {
      const source = connection(c.id);
      if (!source.enabled) throw new Error('Turn the GitHub connection on before syncing.');
      await sync(source);
      return { id: source.id, lastSyncedAt: source.lastSyncedAt };
    }
    if (c.action === 'linkPullRequest') {
      const source = connection(c.connectionId);
      if (!source.repositories.includes(c.repository)) throw new Error('That repository is not on this GitHub connection.');
      if (organizationOf(c.ticketId) !== source.organizationId) throw new Error('Ticket not found.');
      const number = Number(c.number);
      if (!Number.isInteger(number) || number < 1) throw new Error('Pull request number must be a positive whole number.');
      const value = store(source, await ready().getPullRequest(source, c.repository, number), c.ticketId, 'hand');
      await save();
      return value;
    }
    if (c.action === 'unlinkPullRequest') {
      const value = link(c.id);
      state.pullRequests = state.pullRequests.filter((item) => item.id !== value.id);
      await save();
      return { id: value.id, deleted: true };
    }
    if (c.action === 'pullRequestDiff') {
      const value = link(c.id);
      const diff = await ready().pullRequestDiff(connection(value.connectionId), value.repository, value.number);
      return { id: value.id, headSha: value.headSha, diff };
    }
    if (c.action === 'reviewPullRequest') {
      const value = link(c.id);
      const source = connection(value.connectionId);
      const review = await ready().reviewPullRequest(source, value.repository, value.number, {
        decision: c.decision,
        body: c.body,
        headSha: c.headSha,
      });
      value.reviews = [...value.reviews, review];
      await save();
      return value;
    }
    if (c.action === 'setAutoMerge') {
      const value = link(c.id);
      if (typeof c.on !== 'boolean') throw new Error('Say whether to fix CI and merge.');
      if (!c.on) {
        const sessionId = value.autoMerge?.status === 'fixing' ? value.autoMerge.sessionId : undefined;
        delete value.autoMerge;
        await save();
        return { ...value, ...(sessionId ? { stoppedSessionId: sessionId } : {}) };
      }
      if (value.state !== 'open') throw new Error('Only an open pull request can be merged.');
      if (!context.principal) throw new Error('Sign in to fix CI and merge.');
      if (typeof c.model !== 'string' || !c.model.trim()) throw new Error('Choose the model that fixes failed checks.');
      value.autoMerge = {
        status: 'watching',
        since: now().toISOString(),
        principal: structuredClone(context.principal),
        model: c.model.trim(),
        attempts: [],
      };
      await save();
      return value;
    }
    throw new Error('Unknown pull request command.');
  }

  return {
    commands,
    command,
    refresh,
    /** Open pull requests someone asked Convoy to fix and merge. */
    watched: () => state.pullRequests.filter((value) => value.autoMerge && ['watching', 'fixing'].includes(value.autoMerge.status)),
    /** What each failed check printed. */
    async checkLogs(value, checks) {
      const source = connection(value.connectionId);
      return Promise.all(
        checks.map(async (check) => ({
          name: check.name,
          log: check.id === undefined ? 'GitHub gave no log for this check.' : await ready().checkLog(source, value.repository, check.id).catch((error) => error.message),
        })),
      );
    },
    /** Squash-merges the pull request at the head whose checks passed, then reads it again. */
    async merge(value) {
      await ready().mergePullRequest(connection(value.connectionId), value.repository, value.number, value.headSha);
      return refresh(value);
    },
    /** Syncs each enabled connection whose last attempt is older than the poll interval. */
    async poll() {
      const current = now().getTime();
      for (const source of state.githubConnections) {
        if (!source.enabled || (source.lastAttemptAt && current - Date.parse(source.lastAttemptAt) < pollMinutes * 60_000)) continue;
        try {
          await sync(source);
        } catch {
          // The error is recorded on the connection for the Integrations page.
        }
      }
    },
  };
}
