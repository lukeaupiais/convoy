const api = 'https://api.github.com';
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function credential(connection) {
  const value = process.env[connection.credentialEnv];
  if (!value) throw new Error(`GitHub credential ${connection.credentialEnv} is unavailable.`);
  return value;
}

/**
 * An issue's state in the words a board matches columns by. Open covers every column before the
 * last, so moving an open issue between those columns leaves GitHub alone.
 */
export const issueStatuses = [
  { name: 'Open', type: 'backlog', fallback: true },
  { name: 'Closed', type: 'completed' },
  { name: 'Closed as not planned', type: 'canceled' },
];
const rawStatus = (state, reason) => String(state).toLowerCase() !== 'closed' ? 'Open'
  : ['not_planned', 'duplicate'].includes(String(reason ?? '').toLowerCase()) ? 'Closed as not planned' : 'Closed';
const stateChange = { Open: { state: 'open' }, Closed: { state: 'closed', state_reason: 'completed' },
  'Closed as not planned': { state: 'closed', state_reason: 'not_planned' } };

const issueFields = 'number title body url state stateReason updatedAt parent { number repository { nameWithOwner } }';

/** GitHub Issues in one repository, sub-issues under their parent, open and closed both ways. */
export function createGithubIssues({ fetcher = fetch } = {}) {
  async function request(connection, path, { method = 'GET', body } = {}) {
    const response = await fetcher(`${api}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${credential(connection)}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) throw new Error('GitHub rejected the credential.');
    if (response.status === 404) throw new Error('GitHub could not find that repository or issue, or the credential cannot see it.');
    if (!response.ok) {
      const error = new Error(`GitHub request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }
  async function graphql(connection, query, variables) {
    const data = await request(connection, '/graphql', { method: 'POST', body: { query, variables } });
    if (data.errors?.length) throw new Error(`GitHub rejected the request: ${data.errors[0].message}`);
    if (!data.data) throw new Error('GitHub returned no data.');
    return data.data;
  }
  const repository = connection => {
    if (!repositoryPattern.test(connection.repository ?? '')) throw new Error('GitHub repository must look like owner/name.');
    const [owner, name] = connection.repository.split('/');
    return { owner, name, path: `/repos/${connection.repository}` };
  };
  // Takes both GraphQL and REST issues. Only GraphQL carries the parent, so REST replies leave it alone.
  const normalize = (connection, issue) => {
    if (!issue?.number || !issue.title) throw new Error('GitHub returned an incomplete issue.');
    if (issue.pull_request) throw new Error('That number is a pull request, not an issue.');
    const raw = rawStatus(issue.state, issue.stateReason ?? issue.state_reason);
    const status = connection.statusMap?.[raw];
    const parent = issue.parent;
    const sameRepository = parent && parent.repository?.nameWithOwner?.toLowerCase() === connection.repository.toLowerCase();
    return {
      remoteId: String(issue.number),
      remoteKey: `${repository(connection).name}#${issue.number}`,
      url: issue.url?.startsWith('https://github.com/') ? issue.url : issue.html_url,
      title: issue.title,
      description: issue.body ?? '',
      remoteVersion: String(issue.updatedAt ?? issue.updated_at ?? `${issue.title}\n${issue.body ?? ''}`),
      fieldOwnership: { title: 'external', description: 'external', ...(status !== undefined ? { status: 'external' } : {}) },
      rawStatus: raw,
      ...(status !== undefined ? { status } : {}),
      ...('parent' in issue ? { parentRemoteId: sameRepository ? String(parent.number) : null } : {}),
    };
  };
  const issuePath = (connection, remoteId) => {
    if (!/^[1-9]\d{0,9}$/.test(String(remoteId))) throw new Error('GitHub issue number is invalid.');
    return `${repository(connection).path}/issues/${remoteId}`;
  };
  return {
    validateConnection(connection) { repository(connection); },
    assertReady(connection) { credential(connection); },
    async probe(connection) {
      const value = await request(connection, repository(connection).path);
      if (!value.has_issues) throw new Error('Issues are turned off for this GitHub repository.');
      return { sourceName: value.full_name, itemCount: value.open_issues_count ?? undefined };
    },
    async listStatuses() { return issueStatuses; },
    async listIssues(connection, limit) {
      return (await this.listIssuesPage(connection, limit)).items.slice(0, limit);
    },
    // GraphQL lists issues without pull requests and carries each sub-issue's parent in one call.
    async listIssuesPage(connection, _limit, cursor) {
      const { owner, name } = repository(connection);
      const data = await graphql(connection,
        `query($owner: String!, $name: String!, $after: String) { repository(owner: $owner, name: $name) {
          issues(first: 100, after: $after, orderBy: { field: CREATED_AT, direction: ASC }) {
            pageInfo { hasNextPage endCursor } nodes { ${issueFields} } } } }`,
        { owner, name, after: cursor ?? null });
      const issues = data.repository?.issues;
      if (!Array.isArray(issues?.nodes)) throw new Error('GitHub issues are unavailable.');
      return { items: issues.nodes.map(issue => normalize(connection, issue)),
        nextCursor: issues.pageInfo?.hasNextPage ? issues.pageInfo.endCursor : undefined };
    },
    async getIssue(connection, remoteId) {
      return normalize(connection, await request(connection, issuePath(connection, remoteId)));
    },
    async createIssue(connection, ticket) {
      const issue = await request(connection, `${repository(connection).path}/issues`,
        { method: 'POST', body: { title: ticket.title, body: ticket.description ?? '' } });
      return normalize(connection, issue);
    },
    async updateIssue(connection, remoteId, fields) {
      const issue = await request(connection, issuePath(connection, remoteId), { method: 'PATCH', body: {
        ...(fields.title !== undefined ? { title: fields.title } : {}),
        ...(fields.description !== undefined ? { body: fields.description } : {}),
      } });
      if (String(issue.number) !== String(remoteId)) throw new Error('GitHub did not confirm the issue update.');
      return normalize(connection, issue);
    },
    async setStatus(connection, remoteId, { status }) {
      const change = stateChange[status];
      if (!change) throw new Error(`GitHub issues cannot be set to ${status}.`);
      const issue = await request(connection, issuePath(connection, remoteId), { method: 'PATCH', body: change });
      const result = normalize(connection, issue);
      if (result.remoteId !== String(remoteId) || result.rawStatus !== status) throw new Error('GitHub did not confirm the status change.');
      return result;
    },
  };
}
