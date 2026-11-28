const nameLimit = 80;

/** The assignee an `agent` label stands for: that agent, or nobody. */
export const agentAssignee = (agent) =>
  agent && agent !== 'Unassigned' ? { kind: 'agent', name: agent } : null;

/** The `agent` label kept for compatibility with workflows, automations and filters. */
export const agentLabel = (assignee) => (assignee?.kind === 'agent' ? assignee.name : 'Unassigned');

/** How an assignee is written in activity: `user:<id>`, `agent:<name>` or empty. */
export const assigneeRef = (assignee) =>
  assignee ? `${assignee.kind}:${assignee.kind === 'user' ? assignee.id : assignee.name}` : '';

/** Give every ticket an assignee from its agent label, once. */
export function migrateAssignees(state) {
  for (const ticket of state.tickets ?? [])
    if (!Object.hasOwn(ticket, 'assignee')) ticket.assignee = agentAssignee(ticket.agent);
}

/** Check an assignee from a command; people must be members of the ticket's project. */
export async function validAssignee(value, projectId, isProjectMember) {
  if (value === null) return null;
  if (value?.kind === 'agent' && typeof value.name === 'string') {
    const name = value.name.trim();
    if (!name || name.length > nameLimit || name === 'Unassigned') throw new Error('Choose an agent name.');
    return { kind: 'agent', name };
  }
  if (value?.kind === 'user' && typeof value.id === 'string' && (await isProjectMember(projectId, value.id)))
    return { kind: 'user', id: value.id };
  throw new Error('Assign a project member or an agent.');
}

export async function validReviewer(value, projectId, isProjectMember) {
  if (value === null) return null;
  if (typeof value === 'string' && (await isProjectMember(projectId, value))) return value;
  throw new Error('The reviewer must be a project member.');
}
