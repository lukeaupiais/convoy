const api = 'https://api.clickup.com/api/v2';

function credential(connection) {
  const value = process.env[connection.credentialEnv];
  if (!value) throw new Error(`ClickUp credential ${connection.credentialEnv} is unavailable.`);
  return value;
}

/** ClickUp status types as the kinds Convoy matches board columns by. */
const kinds = { open: 'backlog', custom: 'started', done: 'completed', closed: 'completed' };

const id = value => encodeURIComponent(value);
/** The container a connection reads: a Space, a Folder or a List. New tasks go to `listId`. */
const scopeOf = connection => connection.scope ?? { kind: 'list', id: connection.listId };

/** ClickUp tasks in a Space, Folder or List, sub-tasks at every level included, with status both ways. */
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
  const list = (connection, listId = connection.listId) => call(connection, 'GET', `list/${id(listId)}`);
  /** The Lists inside a Space (in and outside its Folders) or a Folder, at most 50. */
  async function listsIn(connection, scope) {
    if (scope.kind === 'list') return [{ id: scope.id }];
    if (scope.kind === 'folder') return (await call(connection, 'GET', `folder/${id(scope.id)}/list?archived=false`)).lists ?? [];
    const [folders, loose] = await Promise.all([
      call(connection, 'GET', `space/${id(scope.id)}/folder?archived=false`),
      call(connection, 'GET', `space/${id(scope.id)}/list?archived=false`),
    ]);
    return [...(folders.folders ?? []).flatMap(folder => folder.lists ?? []), ...(loose.lists ?? [])].slice(0, 50);
  }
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
      // custom_item_id 0 is a plain Task; Folders hidden by ClickUp hold folderless Lists.
      remoteTypes: [String(task.custom_item_id ?? 0)],
      containers: [
        ...(task.folder?.id && !task.folder.hidden ? [{ kind: 'folder', id: String(task.folder.id), name: task.folder.name, url: `https://app.clickup.com/${task.team_id ?? ''}` }] : []),
        ...(task.list?.id ? [{ kind: 'list', id: String(task.list.id), name: task.list.name, url: `https://app.clickup.com/${task.team_id ?? ''}/v/li/${task.list.id}` }] : []),
      ],
    };
  };
  return {
    assertReady(connection) { credential(connection); },
    async probe(connection) {
      const scope = scopeOf(connection);
      const value = await call(connection, 'GET', `${scope.kind}/${id(scope.id)}`);
      if (String(value.id) !== String(scope.id)) throw new Error(`ClickUp ${scope.kind} is unavailable to this credential.`);
      return { sourceName: value.name, itemCount: value.task_count ?? undefined };
    },
    /** Every status used by a List in scope, in the order the first List shows them. */
    async listStatuses(connection) {
      const seen = new Map();
      for (const { id: listId } of await listsIn(connection, scopeOf(connection))) {
        const value = await list(connection, listId);
        if (!Array.isArray(value.statuses)) throw new Error('ClickUp list statuses are unavailable.');
        for (const status of [...value.statuses].sort((a, b) => a.orderindex - b.orderindex))
          if (!seen.has(status.status)) seen.set(status.status, { name: status.status, type: kinds[status.type] ?? 'started' });
      }
      return [...seen.values()];
    },
    /** Task, Milestone and the Workspace's own task types. */
    async listTypes(connection) {
      const base = [{ id: '0', name: 'Task' }, { id: '1', name: 'Milestone' }];
      if (!connection.workspaceId) return base;
      const data = await call(connection, 'GET', `team/${id(connection.workspaceId)}/custom_item`);
      return [...base, ...(data.custom_items ?? []).map(item => ({ id: String(item.id), name: item.name }))];
    },
    /** The picker: Workspaces, then Spaces, then Folders and Lists. Any but a Workspace can be chosen. */
    async browse(connection, parent) {
      const node = (kind, value, workspaceId) => ({ kind, id: String(value.id), name: value.name, workspaceId,
        selectable: kind !== 'workspace', hasChildren: kind !== 'list' });
      if (!parent) return ((await call(connection, 'GET', 'team')).teams ?? []).map(team => node('workspace', team, String(team.id)));
      const ws = parent.workspaceId;
      if (parent.kind === 'workspace')
        return ((await call(connection, 'GET', `team/${id(parent.id)}/space?archived=false`)).spaces ?? []).map(space => node('space', space, ws));
      if (parent.kind === 'space') {
        const [folders, loose] = await Promise.all([
          call(connection, 'GET', `space/${id(parent.id)}/folder?archived=false`),
          call(connection, 'GET', `space/${id(parent.id)}/list?archived=false`),
        ]);
        return [...(folders.folders ?? []).map(folder => node('folder', folder, ws)), ...(loose.lists ?? []).map(value => node('list', value, ws))];
      }
      if (parent.kind === 'folder')
        return ((await call(connection, 'GET', `folder/${id(parent.id)}/list?archived=false`)).lists ?? []).map(value => node('list', value, ws));
      return [];
    },
    async listIssues(connection, limit) {
      return (await this.listIssuesPage(connection, limit)).items.slice(0, limit);
    },
    // ClickUp pages are 100 tasks; the cursor is the next page number. A Space or Folder reads the
    // Workspace's filtered tasks, which has no last_page flag: a full page means there may be more.
    async listIssuesPage(connection, _limit, cursor) {
      const page = cursor === undefined ? 0 : Number(cursor);
      if (!Number.isInteger(page) || page < 0) throw new Error('ClickUp page cursor is invalid.');
      const scope = scopeOf(connection);
      const query = `page=${page}&subtasks=true&include_closed=true&include_markdown_description=true`;
      const path = scope.kind === 'list' ? `list/${id(scope.id)}/task?${query}`
        : `team/${id(connection.workspaceId)}/task?${query}&${scope.kind === 'space' ? 'space_ids' : 'project_ids'}[]=${id(scope.id)}`;
      const data = await call(connection, 'GET', path);
      if (!Array.isArray(data.tasks)) throw new Error('ClickUp tasks are unavailable.');
      const more = data.tasks.length > 0 && (data.last_page === false || (data.last_page === undefined && data.tasks.length >= 100));
      return { items: data.tasks.map(task => normalize(connection, task)), nextCursor: more ? String(page + 1) : undefined };
    },
    async getIssue(connection, remoteId) {
      return normalize(connection, await call(connection, 'GET', `task/${encodeURIComponent(remoteId)}?include_markdown_description=true`));
    },
    async createIssue(connection, ticket) {
      const task = await call(connection, 'POST', `list/${id(connection.listId)}/task`,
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
