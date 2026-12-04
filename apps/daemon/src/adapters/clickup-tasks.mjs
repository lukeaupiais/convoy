const api = 'https://api.clickup.com/api/v2';

function credential(connection) {
  const value = process.env[connection.credentialEnv];
  if (!value) throw new Error(`ClickUp credential ${connection.credentialEnv} is unavailable.`);
  return value;
}

/** ClickUp status types as the kinds Convoy matches board columns by. */
const kinds = { open: 'backlog', custom: 'started', done: 'completed', closed: 'completed' };

/** ClickUp tasks in one list, sub-tasks at every level included, with status both ways. */
export function createClickupTasks({ fetcher = fetch } = {}) {
  async function call(connection, method, path, body) {
    const response = await fetcher(`${api}/${path}`, {
      method,
      headers: { Authorization: credential(connection), 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const error = new Error(`ClickUp request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }
  const list = connection => call(connection, 'GET', `list/${encodeURIComponent(connection.listId)}`);
  const normalize = (connection, task) => {
    if (!task?.id || !task.name) throw new Error('ClickUp returned an incomplete task.');
    const raw = task.status?.status;
    const status = raw !== undefined ? connection.statusMap?.[raw] : undefined;
    return {
      remoteId: task.id,
      remoteKey: task.custom_id ?? task.id,
      url: task.url ?? `https://app.clickup.com/t/${encodeURIComponent(task.id)}`,
      title: task.name,
      description: task.markdown_description ?? task.description ?? '',
      remoteVersion: String(task.date_updated ?? `${task.name}\n${task.description ?? ''}`),
      fieldOwnership: { title: 'external', description: 'external', ...(status !== undefined ? { status: 'external' } : {}) },
      ...(raw !== undefined ? { rawStatus: raw, ...(status !== undefined ? { status } : {}) } : {}),
      parentRemoteId: task.parent ?? null,
    };
  };
  return {
    assertReady(connection) { credential(connection); },
    async probe(connection) {
      const value = await list(connection);
      if (String(value.id) !== String(connection.listId)) throw new Error('ClickUp list is unavailable to this credential.');
      return { sourceName: value.name, itemCount: value.task_count ?? undefined };
    },
    async listStatuses(connection) {
      const value = await list(connection);
      if (!Array.isArray(value.statuses)) throw new Error('ClickUp list statuses are unavailable.');
      return [...value.statuses]
        .sort((a, b) => a.orderindex - b.orderindex)
        .map(status => ({ name: status.status, type: kinds[status.type] ?? 'started' }));
    },
    async listIssues(connection, limit) {
      return (await this.listIssuesPage(connection, limit)).items.slice(0, limit);
    },
    // ClickUp pages are 100 tasks; the cursor is the next page number.
    async listIssuesPage(connection, _limit, cursor) {
      const page = cursor === undefined ? 0 : Number(cursor);
      if (!Number.isInteger(page) || page < 0) throw new Error('ClickUp page cursor is invalid.');
      const data = await call(connection, 'GET',
        `list/${encodeURIComponent(connection.listId)}/task?page=${page}&subtasks=true&include_closed=true&include_markdown_description=true`);
      if (!Array.isArray(data.tasks)) throw new Error('ClickUp tasks are unavailable.');
      const more = data.last_page === false && data.tasks.length > 0;
      return { items: data.tasks.map(task => normalize(connection, task)), nextCursor: more ? String(page + 1) : undefined };
    },
    async getIssue(connection, remoteId) {
      return normalize(connection, await call(connection, 'GET', `task/${encodeURIComponent(remoteId)}?include_markdown_description=true`));
    },
    async createIssue(connection, ticket) {
      const task = await call(connection, 'POST', `list/${encodeURIComponent(connection.listId)}/task`,
        { name: ticket.title, markdown_content: ticket.description ?? '' });
      if (!task?.id) throw new Error('ClickUp did not confirm task creation.');
      return normalize(connection, task);
    },
    async updateIssue(connection, remoteId, fields) {
      const task = await call(connection, 'PUT', `task/${encodeURIComponent(remoteId)}`, {
        ...(fields.title !== undefined ? { name: fields.title } : {}),
        ...(fields.description !== undefined ? { markdown_content: fields.description } : {}),
      });
      if (task?.id !== remoteId) throw new Error('ClickUp did not confirm the task update.');
      // The update reply has no Markdown description; it is the one just sent.
      return normalize(connection, { ...task, markdown_description: task.markdown_description ?? fields.description });
    },
    async setStatus(connection, remoteId, { status }) {
      const task = await call(connection, 'PUT', `task/${encodeURIComponent(remoteId)}`, { status });
      if (task?.id !== remoteId || task.status?.status?.toLowerCase() !== status.toLowerCase())
        throw new Error('ClickUp did not confirm the status change.');
      return normalize(connection, task);
    },
  };
}
