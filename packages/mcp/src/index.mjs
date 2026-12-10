import { createMcpServer } from './protocol.mjs';
import { ticketTools } from './ticket-tools.mjs';

export { createMcpServer, ToolInputError } from './protocol.mjs';
export { serveStdio } from './stdio.mjs';

const instructions =
  'Convoy is a project tracker where people and AI agents share work. Tickets are numbered (#42) and ' +
  'sit in a board column, which is their status. Use search_tickets to find work and get_ticket to ' +
  'read one ticket in full before changing it.';

/**
 * The Convoy MCP server. `api.snapshot()` returns the runtime overview the caller can see;
 * `api.command(action, input)` runs one runtime command as that caller and returns its result.
 */
export function createConvoyMcp(api, { version = '0.1.0' } = {}) {
  return createMcpServer({ name: 'convoy', version, instructions, tools: ticketTools(api) });
}
