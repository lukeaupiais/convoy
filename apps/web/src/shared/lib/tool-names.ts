import { humanize } from './humanize';

/** One short name per agent tool, used in chat activity and the tool library. */
const toolNames: Record<string, string> = {
  read_file: 'Read file',
  list_files: 'List files',
  search_files: 'Search files',
  inspect_repository: 'Check repository',
  write_file: 'Write file',
  apply_patch: 'Patch file',
  shell: 'Run command',
  start_command: 'Start background command',
  command_status: 'Check command',
  read_command_output: 'Read command output',
  send_command_input: 'Send command input',
  stop_command: 'Stop command',
  list_work: 'Browse work',
  create_ticket: 'Create ticket',
  link_ticket: 'Link ticket',
  update_ticket: 'Update ticket',
  request_execution: 'Start work on a ticket',
  remember_context: 'Remember context',
  release_assignment: 'Release ticket',
  ask_user: 'Ask a question',
  request_access: 'Ask for access',
  submit_step: 'Submit workflow step',
  finish_incomplete: 'Stop with work left',
  move_ticket: 'Move ticket',
  search_knowledge: 'Search wiki',
  read_knowledge: 'Read wiki page',
  web_search: 'Search the web',
  read_page: 'Read web page',
  browser_open: 'Open page',
  browser_click: 'Click',
  browser_type: 'Type',
  browser_read: 'Look at page',
  browser_back: 'Go back',
  create_artifact: 'Make artifact',
  remember: 'Remember',
  forget: 'Forget',
  update_artifact: 'Update artifact',
  load_skill: 'Load skill',
  read_skill_resource: 'Read skill resource',
};

export function toolName(tool: string) {
  return toolNames[tool] ?? humanize(tool);
}
