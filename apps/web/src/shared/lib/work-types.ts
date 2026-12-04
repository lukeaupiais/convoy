import type { Project, Ticket, WorkType } from '../api/runtime';

/** Shown until the daemon sends a project's own types; matches its defaults. */
export const defaultWorkTypes: WorkType[] = [
  { id: 'epic', name: 'Epic', icon: 'zap', color: 'gold', topLevel: true },
  { id: 'milestone', name: 'Milestone', icon: 'flag', color: 'amber', topLevel: true },
  { id: 'story', name: 'Story', icon: 'bookmark', color: 'green' },
  { id: 'task', name: 'Task', icon: 'square-check', color: 'teal' },
  { id: 'bug', name: 'Bug', icon: 'bug', color: 'red' },
  { id: 'subtask', name: 'Sub-task', icon: 'list-tree', color: 'grey' },
];

export const workTypeIcons = [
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
] as const;
export const workTypeColors = ['gold', 'teal', 'green', 'amber', 'red', 'grey'] as const;

type Projects = { projects: Pick<Project, 'id' | 'workTypes'>[] };

export const projectWorkTypes = (state: Projects, projectId: string) =>
  state.projects.find((p) => p.id === projectId)?.workTypes ?? defaultWorkTypes;

/** A ticket's type; a type the project no longer has reads as a plain task. */
export function workTypeOf(state: Projects, ticket: Pick<Ticket, 'projectId' | 'workType'>) {
  const types = projectWorkTypes(state, ticket.projectId);
  const id = ticket.workType ?? 'task';
  return types.find((t) => t.id === id) ?? { id, name: id, icon: 'circle', color: 'grey' };
}
