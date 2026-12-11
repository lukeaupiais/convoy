const READ_ACTIONS = new Set(['readTicketActivity', 'getWorkflowRun']);

/**
 * Limits an AI app's MCP calls to what each project's organization allows (`levels` maps a
 * project ID to `read` or `write`; projects not in it are off). Projects that are off, and
 * everything in them, are left out of the snapshot. Commands name their project directly or
 * through a ticket; any other command, or one in a project the app may not change, is refused.
 */
export function guardAiApp(api, levels) {
  const visible = (item) =>
    !item || typeof item !== 'object' || !('projectId' in item) || levels.has(item.projectId);
  const check = (projectId, write) => {
    const level = levels.get(projectId);
    if (!level) throw new Error('Your organization does not let AI apps use this project.');
    if (write && level !== 'write')
      throw new Error('Your organization lets AI apps only read this project.');
  };

  async function snapshot() {
    const state = await api.snapshot();
    return Object.fromEntries(
      Object.entries(state).map(([key, value]) => [
        key,
        key === 'projects'
          ? value.filter((project) => levels.has(project.id))
          : Array.isArray(value)
            ? value.filter(visible)
            : value,
      ]),
    );
  }

  async function command(action, input = {}) {
    if (action === 'getWorkflowRun') {
      const run = await api.command(action, input);
      check(run?.projectId, false);
      return run;
    }
    let projectId = input.projectId;
    // updateTicket names its ticket `taskId`; the other ticket commands say `ticketId`.
    const ticketId = input.ticketId ?? input.taskId;
    if (projectId === undefined && ticketId !== undefined)
      projectId = (await api.snapshot()).tickets?.find(
        (ticket) => ticket.id === Number(ticketId),
      )?.projectId;
    check(projectId, !READ_ACTIONS.has(action));
    return api.command(action, input);
  }

  async function session(id) {
    const found = await api.session?.(id);
    if (found) check(found.projectId, false);
    return found;
  }

  return { snapshot, command, ...(api.session ? { session } : {}) };
}
