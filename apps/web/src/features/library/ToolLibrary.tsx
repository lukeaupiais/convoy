import type { CapabilityTool } from '../../../../../packages/contracts/src';

const descriptions: Record<string, { title: string; brief: string }> = {
  read_file: {
    title: 'Read a file',
    brief: 'Read part of a project file.',
  },
  list_files: {
    title: 'List files',
    brief: 'See which files the project has without opening them.',
  },
  search_files: {
    title: 'Search files',
    brief: 'Search project files for text.',
  },
  inspect_repository: {
    title: 'Check the repository',
    brief: 'See uncommitted changes and recent commits.',
  },
  write_file: {
    title: 'Write a file',
    brief: 'Create a file or replace its contents.',
  },
  apply_patch: {
    title: 'Patch a file',
    brief: 'Update, add, delete or move one or more files.',
  },
  shell: {
    title: 'Run a command',
    brief: 'Run a command in the project.',
  },
  read_command_output: {
    title: 'Read command output',
    brief: 'Read more output from a command the agent ran.',
  },
  send_command_input: {
    title: 'Send command input',
    brief: 'Type into a command that’s still running.',
  },
  list_work: {
    title: 'Browse work',
    brief: 'Find projects and tickets.',
  },
  create_ticket: {
    title: 'Create a ticket',
    brief: 'Record a new piece of work.',
  },
  link_ticket: {
    title: 'Link a ticket',
    brief: 'Connect a ticket to the conversation.',
  },
  update_ticket: {
    title: 'Update a ticket',
    brief: 'Refine a ticket’s title and description.',
  },
  request_execution: {
    title: 'Start work on a ticket',
    brief: 'Continue, delegate, or queue a ticket.',
  },
  remember_context: {
    title: 'Remember context',
    brief: 'Keep important decisions and next steps.',
  },
  release_assignment: {
    title: 'Release a ticket',
    brief: 'Free the agent from its current assignment.',
  },
  ask_user: {
    title: 'Ask a question',
    brief: 'Ask you for missing information.',
  },
  submit_step: {
    title: 'Submit a workflow step',
    brief: 'Report a step’s result for validation.',
  },
  load_skill: {
    title: 'Load a skill',
    brief: 'Bring a selected skill’s instructions into context.',
  },
  read_skill_resource: {
    title: 'Read a skill resource',
    brief: 'Read a reference bundled with a skill.',
  },
};

export function toolDescription(tool: CapabilityTool) {
  return descriptions[tool.name] ?? { title: tool.name, brief: tool.description };
}
