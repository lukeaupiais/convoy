import { createMcpServer } from './protocol.mjs';
import { ticketTools } from './ticket-tools.mjs';
import { workflowTools } from './workflow-tools.mjs';
import { ticketWidget } from './ticket-widget.mjs';

export { createMcpServer, ToolInputError } from './protocol.mjs';
export { serveStdio } from './stdio.mjs';

const instructions =
  'Convoy is a project tracker where people and AI agents share work. Tickets are numbered (#42) and ' +
  'sit in a board column, which is their status. Use search_tickets to find work and get_ticket to ' +
  'read one ticket in full before changing it. Workflows are the steps agents follow; list_runs ' +
  'shows their runs, with the ones waiting on a person first.';

/**
 * The Convoy MCP server. `api.snapshot()` returns the runtime overview the caller can see;
 * `api.command(action, input)` runs one runtime command as that caller and returns its result;
 * the optional `api.session(id)` returns one run's session with its events. With `readOnly`,
 * only the tools marked read-only are offered, and the others cannot be called.
 */
export function createConvoyMcp(api, { version = '0.1.0', readOnly = false } = {}) {
  const tools = [...ticketTools(api), ...workflowTools(api)];
  return createMcpServer({
    name: 'convoy',
    version,
    instructions,
    tools: readOnly ? tools.filter((tool) => tool.annotations?.readOnlyHint) : tools,
    resources: [ticketWidget],
  });
}
