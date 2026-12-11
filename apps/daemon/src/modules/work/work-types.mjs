/**
 * Work types per project, as in Jira: the kinds of work a board holds. A type says what the work is;
 * the parent link says where it sits. Top-level types (Epic, Milestone) never sit under another ticket,
 * and a new sub-task gets the Sub-task type.
 */
export const defaultWorkTypes = () => [
  { id: 'epic', name: 'Epic', icon: 'zap', color: 'gold', topLevel: true },
  { id: 'milestone', name: 'Milestone', icon: 'flag', color: 'amber', topLevel: true },
  { id: 'story', name: 'Story', icon: 'bookmark', color: 'green' },
  { id: 'task', name: 'Task', icon: 'square-check', color: 'teal' },
  { id: 'bug', name: 'Bug', icon: 'bug', color: 'red' },
  { id: 'subtask', name: 'Sub-task', icon: 'list-tree', color: 'grey' },
];
const icons = new Set([
  'zap',
  'flag',
  'bookmark',
  'square-check',
  'bug',
  'list-tree',
  'circle',
  'star',
  'rocket',
  'beaker',
  'file-text',
  'target',
]);
const colors = new Set(['gold', 'teal', 'green', 'amber', 'red', 'grey']);

export function createWorkTypes({ state }) {
  const project = (id) => state.projects?.find((value) => value.id === id);
  const ensure = () => {
    for (const value of state.projects ?? []) value.workTypes ??= defaultWorkTypes();
  };
  ensure();
  // Tickets can carry a type the project's list lacks, such as imported support tickets from
  // before work types existed. Add those back so the tickets stay editable and filterable.
  for (const value of state.projects ?? []) {
    const listed = new Set(value.workTypes.map((type) => type.id));
    for (const t of state.tickets ?? []) {
      const id = t.workType ?? 'task';
      if (t.projectId !== value.id || listed.has(id) || !/^[a-z][a-z0-9-]{0,39}$/.test(id))
        continue;
      listed.add(id);
      value.workTypes.push({
        id,
        name: id[0].toUpperCase() + id.slice(1).replace(/-/g, ' '),
        icon: 'circle',
        color: 'grey',
      });
    }
  }
  const typesOf = (projectId) => project(projectId)?.workTypes ?? defaultWorkTypes();
  const known = (projectId, id) => typesOf(projectId).some((type) => type.id === id);
  const topLevel = (projectId, id) =>
    Boolean(typesOf(projectId).find((type) => type.id === id)?.topLevel);
  function validated(projectId, input) {
    if (!Array.isArray(input) || !input.length || input.length > 30)
      throw new Error('A project needs 1–30 work types.');
    const ids = new Set();
    const result = input.map((type) => {
      const id = String(type?.id ?? '');
      if (!/^[a-z][a-z0-9-]{0,39}$/.test(id) || ids.has(id))
        throw new Error('Each work type needs its own short ID.');
      ids.add(id);
      const name = typeof type.name === 'string' ? type.name.trim() : '';
      if (!name || name.length > 40) throw new Error('A work type name must be 1–40 characters.');
      return {
        id,
        name,
        icon: icons.has(type.icon) ? type.icon : 'circle',
        color: colors.has(type.color) ? type.color : 'grey',
        ...(type.topLevel ? { topLevel: true } : {}),
      };
    });
    const used = new Set(
      (state.tickets ?? [])
        .filter((t) => t.projectId === projectId)
        .map((t) => t.workType ?? 'task'),
    );
    const missing = [...used].filter((id) => !ids.has(id));
    if (missing.length)
      throw new Error(
        `Tickets still use ${missing.join(', ')}. Change their type before removing it.`,
      );
    for (const type of result.filter((value) => value.topLevel))
      if (
        state.tickets.some(
          (t) =>
            t.projectId === projectId &&
            (t.workType ?? 'task') === type.id &&
            t.parentId !== undefined,
        )
      )
        throw new Error(
          `Some ${type.name} tickets sit under another ticket, so ${type.name} can't be top-level.`,
        );
    return result;
  }
  return {
    commands: ['saveWorkTypes'],
    ensure,
    list: typesOf,
    known,
    topLevel,
    command(c) {
      if (c.action !== 'saveWorkTypes') return null;
      const value = project(c.projectId);
      if (!value) throw new Error('Project not found.');
      value.workTypes = validated(value.id, c.workTypes);
      value.revision = (value.revision ?? 0) + 1;
      return value.workTypes;
    },
    /** The type a new ticket gets: the one asked for, Sub-task under a parent, else the board's or Task. */
    creationType(c, boardType) {
      if (c.workType !== undefined) {
        if (!known(c.projectId, c.workType))
          throw new Error("Choose one of the project's work types.");
        return c.workType;
      }
      if (c.parentId != null && known(c.projectId, 'subtask')) return 'subtask';
      // A board's own creation type wins: its filters only show tickets of that type.
      return boardType || 'task';
    },
    /** Check a type change on an existing ticket. */
    checkChange(t, workType) {
      if (!known(t.projectId, workType)) throw new Error("Choose one of the project's work types.");
      if (topLevel(t.projectId, workType) && t.parentId !== undefined)
        throw new Error('Remove the parent before making this a top-level ticket.');
    },
  };
}
