const endpoint = 'https://api.linear.app/graphql';

function credential(connection) {
  const value = process.env[connection.credentialEnv];
  if (!value) throw new Error(`Linear credential ${connection.credentialEnv} is unavailable.`);
  return value;
}

async function graphql(connection, query, variables, fetcher = fetch) {
  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: credential(connection) },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Linear request failed (${response.status}).`);
  const body = await response.json();
  if (body.errors?.length) throw new Error(`Linear rejected the request: ${body.errors[0].message}`);
  if (!body.data) throw new Error('Linear returned no data.');
  return body.data;
}

function page(connection, issues, normalize) {
  if (!issues?.nodes) throw new Error('Linear team or issues unavailable.');
  const { nodes, pageInfo } = issues;
  if (pageInfo?.hasNextPage && (!pageInfo.endCursor || !nodes.length)) throw new Error('Linear returned an invalid next page.');
  return { items: nodes.map(issue => normalize(connection, issue)), nextCursor: pageInfo?.hasNextPage ? pageInfo.endCursor : undefined };
}

/** A Linear Project narrows a connection to that project's issues; otherwise it reads the whole Team. */
const projectOf = connection => connection.scope?.kind === 'project' ? connection.scope.id : undefined;

export function createLinearTickets({ fetcher = fetch } = {}) {
  const call = (connection, query, variables) => graphql(connection, query, variables, fetcher);
  // A matched workflow state makes status two-way; sub-issues keep their parent.
  const normalize = (connection, issue) => {
    if (!issue) return issue;
    const status = issue.state ? connection.statusMap?.[issue.state.name] : undefined;
    return {
      remoteId: issue.id,
      remoteKey: issue.identifier,
      url: issue.url,
      title: issue.title,
      description: issue.description ?? '',
      remoteVersion: issue.updatedAt ?? `${issue.title}\n${issue.description ?? ''}`,
      fieldOwnership: { title: 'external', description: 'external', ...(status !== undefined ? { status: 'external' } : {}) },
      ...(issue.state ? { rawStatus: issue.state.name, ...(status !== undefined ? { status } : {}) } : {}),
      ...('parent' in issue ? { parentRemoteId: issue.parent?.id ?? null } : {}),
      ...(issue.team ? { sourceScope: issue.team.id } : {}),
      ...(issue.labels ? { remoteTypes: issue.labels.nodes.map(label => label.name) } : {}),
      ...('project' in issue ? { containers: issue.project && !projectOf(connection) ? [{ kind: 'project', id: issue.project.id, name: issue.project.name, url: issue.project.url }] : [] } : {}),
    };
  };
  const fields = 'id identifier url title description updatedAt state { id name type } parent { id } labels(first: 20) { nodes { name } } project { id name url }';
  async function states(connection) {
    const data = await call(connection,
      'query($id: String!) { team(id: $id) { states(first: 100) { nodes { id name type position } } } }',
      { id: connection.teamId });
    const nodes = data.team?.states?.nodes;
    if (!Array.isArray(nodes)) throw new Error('Linear team states are unavailable.');
    return [...nodes].sort((a, b) => a.position - b.position);
  }
  return {
    assertReady(connection) { credential(connection); },
    async probe(connection) {
      const data = await call(connection,
        'query($id: String!) { team(id: $id) { id name } }',
        { id: connection.teamId });
      if (data.team?.id !== connection.teamId) throw new Error('Linear team is unavailable to this credential.');
      const project = projectOf(connection);
      if (!project) return { sourceName: data.team.name, teamName: data.team.name, itemCount: undefined };
      const found = await call(connection, 'query($id: String!) { project(id: $id) { id name teams { nodes { id } } } }', { id: project });
      if (found.project?.id !== project || !found.project.teams?.nodes?.some(team => team.id === connection.teamId))
        throw new Error('Linear project is unavailable to this credential or team.');
      return { sourceName: found.project.name, teamName: data.team.name, itemCount: undefined };
    },
    /** The picker: Teams, then each Team's Projects. Both can be chosen. */
    async browse(connection, parent) {
      if (!parent) {
        const data = await call(connection, 'query { teams(first: 100) { nodes { id name } } }', {});
        return (data.teams?.nodes ?? []).map(team => ({ kind: 'team', id: team.id, name: team.name, teamId: team.id, selectable: true, hasChildren: true }));
      }
      if (parent.kind !== 'team') return [];
      const data = await call(connection, 'query($id: String!) { team(id: $id) { projects(first: 100) { nodes { id name } } } }', { id: parent.id });
      return (data.team?.projects?.nodes ?? []).map(project => ({ kind: 'project', id: project.id, name: project.name, teamId: parent.id, selectable: true, hasChildren: false }));
    },
    async createIssue(connection, ticket) {
      const data = await call(connection,
        'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url title } } }',
        { input: { teamId: connection.teamId, ...(projectOf(connection) ? { projectId: projectOf(connection) } : {}), title: ticket.title, description: ticket.description } });
      const issue = data.issueCreate?.issue;
      if (!data.issueCreate?.success || !issue?.id || !issue?.identifier || !issue?.url) throw new Error('Linear did not confirm issue creation.');
      return normalize(connection, issue);
    },
    async getIssue(connection, remoteId) {
      const data = await call(connection,
        `query($id: String!) { issue(id: $id) { ${fields} team { id } } }`,
        { id: remoteId });
      return normalize(connection, data.issue);
    },
    /** Linear has no issue types; its team labels (Bug, Feature) stand in for them. */
    async listTypes(connection) {
      const data = await call(connection, 'query($id: String!) { team(id: $id) { labels(first: 100) { nodes { name } } } }', { id: connection.teamId });
      return [...new Set((data.team?.labels?.nodes ?? []).map(label => label.name))].map(name => ({ id: name, name }));
    },
    async listStatuses(connection) {
      return (await states(connection)).map(({ name, type }) => ({ name, type }));
    },
    async setStatus(connection, remoteId, { status }) {
      const state = (await states(connection)).find(value => value.name === status);
      if (!state) throw Object.assign(new Error(`Linear has no "${status}" state for this team.`), { status: 422 });
      const data = await call(connection,
        `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { ${fields} } } }`,
        { id: remoteId, input: { stateId: state.id } });
      const issue = data.issueUpdate?.issue;
      if (!data.issueUpdate?.success || issue?.id !== remoteId || issue.state?.id !== state.id) throw new Error('Linear did not confirm the state change.');
      return normalize(connection, issue);
    },
    async updateIssue(connection, remoteId, fields) {
      const data = await call(connection,
        'mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier url title description } } }',
        { id: remoteId, input: fields });
      if (!data.issueUpdate?.success || data.issueUpdate.issue?.id !== remoteId) throw new Error('Linear did not confirm the issue update.');
      return normalize(connection, data.issueUpdate.issue);
    },
    async listIssues(connection, limit) {
      return (await this.listIssuesPage(connection, limit)).items;
    },
    async listIssuesPage(connection, limit, cursor) {
      const project = projectOf(connection);
      if (project) {
        const data = await call(connection,
          `query($team: ID!, $project: ID!, $first: Int!, $after: String) { issues(first: $first, after: $after, filter: { team: { id: { eq: $team } }, project: { id: { eq: $project } } }) { nodes { ${fields} } pageInfo { hasNextPage endCursor } } }`,
          { team: connection.teamId, project, first: limit, after: cursor ?? null });
        return page(connection, data.issues, normalize);
      }
      const data = await call(connection,
        `query($id: String!, $first: Int!, $after: String) { team(id: $id) { issues(first: $first, after: $after) { nodes { ${fields} } pageInfo { hasNextPage endCursor } } } }`,
        { id: connection.teamId, first: limit, after: cursor ?? null });
      return page(connection, data.team?.issues, normalize);
    },
  };
}
