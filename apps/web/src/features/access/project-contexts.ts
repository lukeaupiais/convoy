import type { RuntimeState } from '../../shared/api/runtime';

/** Every project the person can switch to, with the context that selects it. */
export function projectContexts(state: Pick<RuntimeState, 'availableContexts' | 'projects'>) {
  const contexts = state.availableContexts?.length
    ? state.availableContexts
    : state.projects.map((value) => ({
        organizationId: value.organizationId,
        teamId: value.teamId,
        projectId: value.id,
      }));
  return contexts.flatMap((context) => {
    const project = state.projects.find((value) => value.id === context.projectId);
    return project
      ? [
          {
            context: {
              organizationId: context.organizationId,
              ...(context.teamId ? { teamId: context.teamId } : {}),
              projectId: project.id,
            },
            project,
          },
        ]
      : [];
  });
}
