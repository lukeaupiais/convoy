/**
 * How a connected board's own kinds of work land in Convoy: each remote type (a ClickUp task type,
 * a Linear label) maps to one of the project's work types, and a remote container above the issues
 * (a Linear Project, a ClickUp List or Folder) can become a ticket of a top-level type, such as an
 * Epic, that its issues sit under. Choices already made are kept; new ones are matched by name.
 */
const key = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');

/** The containers each provider can turn into tickets, outermost first. */
export const containerKinds = { linear: ['project'], clickup: ['folder', 'list'] };

export function matchTypes(source, remote, types) {
  const known = (id) => id === '' || types.some((type) => type.id === id);
  const typeMap = {};
  for (const value of remote) {
    const kept = source.typeMap?.[value.id];
    if (kept !== undefined && known(kept)) { typeMap[value.id] = kept; continue; }
    const match = types.find((type) => key(type.name) === key(value.name) || key(type.id) === key(value.name));
    if (match) typeMap[value.id] = match.id;
  }
  const levelMap = {};
  const top = types.find((type) => type.id === 'epic' && type.topLevel) ?? types.find((type) => type.topLevel);
  for (const kind of containerKinds[source.provider] ?? []) {
    const kept = source.levelMap?.[kind];
    if (kept !== undefined && known(kept)) levelMap[kind] = kept;
    // A Linear Project is an Epic unless the connection reads that one project.
    else levelMap[kind] = kind === 'project' && source.scope?.kind !== 'project' && top ? top.id : '';
  }
  return { sourceTypes: remote.map(({ id, name }) => ({ id, name })), typeMap, levelMap };
}

/** The work type a remote issue maps to, if any of its remote types is mapped. */
export function mappedType(source, normalized) {
  for (const id of normalized.remoteTypes ?? []) if (source.typeMap?.[id]) return source.typeMap[id];
  return undefined;
}

/** The innermost container of this issue that the connection turns into a ticket. */
export function mappedContainer(source, normalized) {
  const found = [...(normalized.containers ?? [])].reverse().find((value) => source.levelMap?.[value.kind]);
  return found && { ...found, workType: source.levelMap[found.kind], remoteId: `${found.kind}:${found.id}` };
}
