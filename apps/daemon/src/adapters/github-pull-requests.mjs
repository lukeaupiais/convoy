const api = 'https://api.github.com';
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function credential(connection) {
  const value = process.env[connection.credentialEnv];
  if (!value) throw new Error(`GitHub credential ${connection.credentialEnv} is unavailable.`);
  return value;
}

function repositoryPath(repository) {
  if (!repositoryPattern.test(repository)) throw new Error('GitHub repository must look like owner/name.');
  return `/repos/${repository}`;
}

const checkState = (run) => {
  if (run.status !== 'completed') return 'pending';
  if (['success', 'neutral'].includes(run.conclusion)) return 'passed';
  if (['skipped', 'cancelled', 'stale'].includes(run.conclusion)) return 'skipped';
  return 'failed';
};

/** GitHub deployment status states in the words a deploy list uses. */
const deploymentState = (state) =>
  ({
    success: 'ready',
    failure: 'failed',
    error: 'failed',
    inactive: 'inactive',
    in_progress: 'building',
    queued: 'building',
    pending: 'building',
  })[state] ?? 'building';

const reviewState = (state) => ({ APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested' })[state] ?? 'commented';

export function createGithubPullRequests({ fetcher = fetch } = {}) {
  // Commit messages never change, so each is fetched once.
  const commitMessages = new Map();
  async function request(connection, path, { method = 'GET', body, accept = 'application/vnd.github+json', text = false } = {}) {
    const response = await fetcher(`${api}${path}`, {
      method,
      headers: {
        Accept: accept,
        Authorization: `Bearer ${credential(connection)}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) throw new Error('GitHub rejected the credential.');
    if (response.status === 404) throw new Error('GitHub could not find that repository or pull request, or the credential cannot see it.');
    if ([405, 409, 422].includes(response.status))
      throw new Error(`GitHub refused the request: ${(await response.json().catch(() => ({}))).message ?? 'unprocessable'}.`);
    if (!response.ok) throw new Error(`GitHub request failed (${response.status}).`);
    return text || accept.endsWith('.diff') ? response.text() : response.json();
  }

  const normalize = (repository, pull) => ({
    repository,
    number: pull.number,
    url: pull.html_url,
    title: pull.title,
    description: (pull.body ?? '').slice(0, 4000),
    author: { login: pull.user?.login ?? 'unknown' },
    branch: pull.head?.ref ?? '',
    base: pull.base?.ref ?? '',
    state: pull.merged_at ? 'merged' : pull.state === 'closed' ? 'closed' : 'open',
    draft: Boolean(pull.draft),
    headSha: pull.head?.sha ?? '',
    requestedReviewers: (pull.requested_reviewers ?? []).map((user) => user.login),
    updatedAt: pull.updated_at,
  });

  return {
    assertReady(connection) {
      credential(connection);
      for (const repository of connection.repositories) repositoryPath(repository);
    },
    async probe(connection) {
      const user = await request(connection, '/user');
      for (const repository of connection.repositories) await request(connection, repositoryPath(repository));
      return { login: user.login, repositoryCount: connection.repositories.length };
    },
    /** The GitHub login the credential acts as. */
    async viewer(connection) {
      return (await request(connection, '/user')).login;
    },
    /** Recently updated pull requests, newest first. */
    async listPullRequests(connection, repository, limit = 50) {
      const pulls = await request(connection, `${repositoryPath(repository)}/pulls?state=all&sort=updated&direction=desc&per_page=${Math.min(limit, 100)}`);
      if (!Array.isArray(pulls)) throw new Error('GitHub returned no pull request list.');
      return pulls.map((pull) => normalize(repository, pull));
    },
    async getPullRequest(connection, repository, number) {
      const path = `${repositoryPath(repository)}/pulls/${Number(number)}`;
      const pull = normalize(repository, await request(connection, path));
      const [reviews, checks] = await Promise.all([
        request(connection, `${path}/reviews?per_page=100`),
        request(connection, `${repositoryPath(repository)}/commits/${pull.headSha}/check-runs?per_page=100`),
      ]);
      return {
        ...pull,
        reviews: reviews.filter((review) => review.state !== 'PENDING').map((review) => ({
          login: review.user?.login ?? 'unknown',
          state: reviewState(review.state),
          sha: review.commit_id,
        })),
        checks: (checks.check_runs ?? []).map((run) => ({ id: run.id, name: run.name, state: checkState(run), url: run.html_url })),
      };
    },
    /**
     * Recent deployments with their latest status and commit message. Hosts such as
     * Vercel and Netlify publish these, so Convoy reads deploys without its own credential.
     */
    async listDeployments(connection, repository, limit = 20) {
      const path = repositoryPath(repository);
      const deployments = await request(
        connection,
        `${path}/deployments?per_page=${Math.min(limit, 50)}`,
      );
      if (!Array.isArray(deployments)) throw new Error('GitHub returned no deployment list.');
      return Promise.all(
        deployments.map(async (deployment) => {
          const [status] = await request(
            connection,
            `${path}/deployments/${Number(deployment.id)}/statuses?per_page=1`,
          );
          if (commitMessages.size > 500) commitMessages.clear();
          if (!commitMessages.has(deployment.sha))
            commitMessages.set(
              deployment.sha,
              await request(connection, `${path}/commits/${encodeURIComponent(deployment.sha)}`)
                .then((commit) => commit.commit?.message ?? '')
                .catch(() => ''),
            );
          return {
            id: String(deployment.id),
            environment: deployment.environment ?? '',
            state: deploymentState(status?.state),
            sha: deployment.sha,
            ref: deployment.ref ?? '',
            message: commitMessages.get(deployment.sha).split('\n')[0].slice(0, 200),
            author: deployment.creator?.login ?? 'unknown',
            url: status?.target_url || status?.log_url || status?.environment_url || '',
            environmentUrl: status?.environment_url || '',
            createdAt: deployment.created_at,
          };
        }),
      );
    },
    /** The unified diff for the pull request's current head. */
    async pullRequestDiff(connection, repository, number) {
      return request(connection, `${repositoryPath(repository)}/pulls/${Number(number)}`, { accept: 'application/vnd.github.diff' });
    },
    /**
     * What a failed check printed, for an agent to fix it: the end of a GitHub Actions job's
     * log, or the summary another app reported. Each log is cut to its last 12,000 characters.
     */
    async checkLog(connection, repository, checkId) {
      const path = repositoryPath(repository);
      const run = await request(connection, `${path}/check-runs/${Number(checkId)}`);
      const summary = [run.output?.title, run.output?.summary, run.output?.text].filter(Boolean).join('\n\n');
      let log = '';
      if (run.app?.slug === 'github-actions')
        log = await request(connection, `${path}/actions/jobs/${Number(checkId)}/logs`, { text: true }).catch(() => '');
      const output = String(log || summary || 'GitHub kept no log for this check.');
      return output.length > 12_000 ? output.slice(-12_000) : output;
    },
    /** Squash-merges the pull request, only if its head is still the commit whose checks passed. */
    async mergePullRequest(connection, repository, number, headSha) {
      const result = await request(connection, `${repositoryPath(repository)}/pulls/${Number(number)}/merge`, {
        method: 'PUT',
        body: { sha: headSha, merge_method: 'squash' },
      });
      return { sha: result.sha };
    },
    /** Posts an approval or a change request against the head the reviewer saw. */
    async reviewPullRequest(connection, repository, number, { decision, body, headSha }) {
      if (!['approve', 'requestChanges'].includes(decision)) throw new Error('Review decision must be approve or requestChanges.');
      if (decision === 'requestChanges' && !body?.trim()) throw new Error('Say what should change.');
      const path = `${repositoryPath(repository)}/pulls/${Number(number)}`;
      const current = await request(connection, path);
      if (current.head?.sha !== headSha) throw new Error('The pull request changed since you opened it. Refresh and review again.');
      const review = await request(connection, `${path}/reviews`, {
        method: 'POST',
        body: { commit_id: headSha, event: decision === 'approve' ? 'APPROVE' : 'REQUEST_CHANGES', ...(body?.trim() ? { body: body.trim() } : {}) },
      });
      return { login: review.user?.login ?? 'unknown', state: reviewState(review.state), sha: review.commit_id };
    },
  };
}
