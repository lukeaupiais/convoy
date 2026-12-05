import type { CapabilityTool } from '../../../../../packages/contracts/src';
import { toolName } from '../../shared/lib/tool-names';

const briefs: Record<string, string> = {
  read_file: 'Read part of a project file.',
  list_files: 'See which files the project has without opening them.',
  search_files: 'Search project files for text.',
  inspect_repository: 'See uncommitted changes and recent commits.',
  write_file: 'Create a file or replace its contents.',
  apply_patch: 'Update, add, delete or move one or more files.',
  shell: 'Run a command in the project.',
  read_command_output: 'Read more output from a command the agent ran.',
  start_command: 'Start a long-running command and keep working.',
  command_status: 'See whether a background command is still running.',
  stop_command: 'Stop a command the agent started.',
  send_command_input: 'Type into a command that’s still running.',
  list_work: 'Find projects and tickets.',
  create_ticket: 'Record a new piece of work.',
  link_ticket: 'Connect a ticket to the conversation.',
  update_ticket: 'Refine a ticket’s title and description.',
  request_execution: 'Continue, delegate, or queue a ticket.',
  remember_context: 'Keep important decisions and next steps.',
  release_assignment: 'Free the agent from its current assignment.',
  ask_user: 'Ask you for missing information.',
  request_access: 'Ask you for more access, such as internet for one site.',
  submit_step: 'Report a step’s result for validation.',
  finish_incomplete: 'End a step early and record what’s still left to do.',
  move_ticket: 'Move a ticket to another column, once you approve it.',
  search_knowledge: 'Search the project’s published wiki pages.',
  read_knowledge: 'Read a published wiki page.',
  web_search: 'Search the web for pages.',
  read_page: 'Read a web page as text.',
  browser_open: 'Open a page in a browser you can watch.',
  browser_click: 'Click something on the browser page.',
  browser_type: 'Type into a field on the browser page.',
  browser_read: 'Look at the browser page again.',
  browser_back: 'Go back a page in the browser.',
  create_artifact: 'Make a document, page or code file shown beside the chat.',
  remember: 'Save a lasting fact about the project for later chats.',
  forget: 'Remove a project memory that is wrong.',
  update_artifact: 'Save a new version of an artifact.',
  load_skill: 'Bring a selected skill’s instructions into context.',
  read_skill_resource: 'Read a reference bundled with a skill.',
};

export function toolDescription(tool: CapabilityTool) {
  return { title: toolName(tool.name), brief: briefs[tool.name] ?? tool.description };
}
