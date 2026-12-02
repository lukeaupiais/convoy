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

/** Finds the ticket a pull request belongs to from a `CVY-16` style ID in its branch or title. */
export function linkedTicketId(pull) {
  for (const text of [pull.branch, pull.title]) {
    const match = /(?:^|[^a-z0-9])cvy-(\d+)(?![0-9])/i.exec(text ?? '');
    if (match) return Number(match[1]);
  }
  return undefined;
}

const checkState = (run) => {
  if (run.status !== 'completed') return 'pending';
  if (['success', 'neutral'].includes(run.conclusion)) return 'passed';
  if (['skipped', 'cancelled', 'stale'].includes(run.conclusion)) return 'skipped';
  return 'failed';
};

const reviewState = (state) => ({ APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested' })[state] ?? 'commented';

export function createGithubPullRequests({ fetcher = fetch } = {}) {
  async function request(connection, path, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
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
    if (response.status === 422) throw new Error(`GitHub refused the request: ${(await response.json().catch(() => ({}))).message ?? 'unprocessable'}.`);
    if (!response.ok) throw new Error(`GitHub request failed (${response.status}).`);
    return accept.endsWith('.diff') ? response.text() : response.json();
  }

  const normalize = (repository, pull) => ({
    repository,
    number: pull.number,
    url: pull.html_url,
    title: pull.title,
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
        checks: (checks.check_runs ?? []).map((run) => ({ name: run.name, state: checkState(run), url: run.html_url })),
      };
    },
    /** The unified diff for the pull request's current head. */
    async pullRequestDiff(connection, repository, number) {
      return request(connection, `${repositoryPath(repository)}/pulls/${Number(number)}`, { accept: 'application/vnd.github.diff' });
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
