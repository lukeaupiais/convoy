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

const issueFields = 'id number title body url state stateReason updatedAt parent { number repository { nameWithOwner } }';
// Read only when the connection names a project, since it needs the token's project scope.
const projectFields = 'projectItems(first: 20) { nodes { id project { url } status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } }';

/** A Projects Status option's kind, from its name, for matching board columns. */
const optionType = name => /done|closed|complete|shipped|released/i.test(name) ? 'completed'
  : /cancel|won.?t|not planned/i.test(name) ? 'canceled' : /backlog|triage|new|inbox/i.test(name) ? 'backlog'
    : /to ?do|ready|next|planned/i.test(name) ? 'unstarted' : 'started';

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
    const item = projectItem(connection, issue);
    const raw = item?.status?.name ?? rawStatus(issue.state, issue.stateReason ?? issue.state_reason);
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
  const fields = connection => connection.projectNumber ? `${issueFields} ${projectFields}` : issueFields;
  // The issue's item in the connection's project; numbers repeat across owners, so the URL decides.
  function projectItem(connection, issue) {
    if (!connection.projectNumber) return undefined;
    const suffix = `/${repository(connection).owner}/projects/${connection.projectNumber}`.toLowerCase();
    return issue.projectItems?.nodes?.find(node => node.project?.url?.toLowerCase().endsWith(suffix));
  }
  async function fetchIssue(connection, remoteId) {
    const { owner, name } = repository(connection);
    const data = await graphql(connection,
      `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) { ${fields(connection)} } } }`,
      { owner, name, number: issueNumber(remoteId) });
    if (!data.repository?.issue) throw new Error('GitHub could not find that issue.');
    return data.repository.issue;
  }
  async function project(connection) {
    const { owner, name } = repository(connection);
    const data = await graphql(connection,
      `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { owner { ... on ProjectV2Owner {
        projectV2(number: $number) { id field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } } } } } } }`,
      { owner, name, number: connection.projectNumber });
    const value = data.repository?.owner?.projectV2;
    if (!value?.field?.options) throw new Error(`GitHub project ${connection.projectNumber} has no Status field this credential can see.`);
    return value;
  }
  // Sets the project's Status, adding the issue to the project first, and closes or reopens it to match.
  async function setProjectStatus(connection, remoteId, status) {
    const board = await project(connection);
    const option = board.field.options.find(value => value.name === status);
    if (!option) throw new Error(`GitHub project has no Status ${status}.`);
    const issue = await fetchIssue(connection, remoteId);
    let itemId = projectItem(connection, issue)?.id;
    if (!itemId) {
      const added = await graphql(connection, 'mutation($project: ID!, $content: ID!) { addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } } }',
        { project: board.id, content: issue.id });
      itemId = added.addProjectV2ItemById?.item?.id;
      if (!itemId) throw new Error('GitHub did not add the issue to the project.');
    }
    await graphql(connection, `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
      updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } } }`,
    { project: board.id, item: itemId, field: board.field.id, option: option.id });
    const closes = ['completed', 'canceled'].includes(optionType(status));
    if (closes !== (issue.state === 'CLOSED'))
      await request(connection, issuePath(connection, remoteId), { method: 'PATCH', body: stateChange[closes ? (optionType(status) === 'canceled' ? 'Closed as not planned' : 'Closed') : 'Open'] });
  }
  const issueNumber = remoteId => {
    if (!/^[1-9]\d{0,9}$/.test(String(remoteId))) throw new Error('GitHub issue number is invalid.');
    return Number(remoteId);
  };
  const issuePath = (connection, remoteId) => `${repository(connection).path}/issues/${issueNumber(remoteId)}`;
  return {
    validateConnection(connection) { repository(connection); },
    assertReady(connection) { credential(connection); },
    async probe(connection) {
      const value = await request(connection, repository(connection).path);
      if (!value.has_issues) throw new Error('Issues are turned off for this GitHub repository.');
      return { sourceName: value.full_name, itemCount: value.open_issues_count ?? undefined };
    },
    // With a project, its Status options are the statuses; an issue outside the project keeps Convoy's.
    async listStatuses(connection) {
      if (!connection.projectNumber) return issueStatuses;
      return (await project(connection)).field.options.map(option => ({ name: option.name, type: optionType(option.name) }));
    },
    async listIssues(connection, limit) {
      return (await this.listIssuesPage(connection, limit)).items.slice(0, limit);
    },
    // GraphQL lists issues without pull requests and carries each sub-issue's parent in one call.
    async listIssuesPage(connection, _limit, cursor) {
      const { owner, name } = repository(connection);
      const data = await graphql(connection,
        `query($owner: String!, $name: String!, $after: String) { repository(owner: $owner, name: $name) {
          issues(first: 100, after: $after, orderBy: { field: CREATED_AT, direction: ASC }) {
            pageInfo { hasNextPage endCursor } nodes { ${fields(connection)} } } } }`,
        { owner, name, after: cursor ?? null });
      const issues = data.repository?.issues;
      if (!Array.isArray(issues?.nodes)) throw new Error('GitHub issues are unavailable.');
      return { items: issues.nodes.map(issue => normalize(connection, issue)),
        nextCursor: issues.pageInfo?.hasNextPage ? issues.pageInfo.endCursor : undefined };
    },
    async getIssue(connection, remoteId) {
      return normalize(connection, await fetchIssue(connection, remoteId));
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
      return normalize(connection, connection.projectNumber ? await fetchIssue(connection, remoteId) : issue);
    },
    async setStatus(connection, remoteId, { status }) {
      const change = stateChange[status];
      if (connection.projectNumber && !change) await setProjectStatus(connection, remoteId, status);
      else if (!change) throw new Error(`GitHub issues cannot be set to ${status}.`);
      else await request(connection, issuePath(connection, remoteId), { method: 'PATCH', body: change });
      const result = normalize(connection, await fetchIssue(connection, remoteId));
      if (result.remoteId !== String(remoteId) || result.rawStatus !== status) throw new Error('GitHub did not confirm the status change.');
      return result;
    },
  };
}
