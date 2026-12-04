import { command } from '../../shared/api/runtime';
import type { Runner, RuntimeState } from '../../shared/api/runtime';

/** Runners a project in this organization can work in, one per code folder. */
export const folderRunners = (state: RuntimeState, organizationId?: string) =>
  state.runners.filter(
    (runner) =>
      !runner.organizationId || !organizationId || runner.organizationId === organizationId,
  );

/**
 * The runner that works in a folder for a project: the one already on that folder gains
 * the project; otherwise this computer starts one there, as the agent setup does.
 */
export async function runnerFor(
  state: RuntimeState,
  runners: Runner[],
  projectId: string,
  repository: string,
) {
  const existing = runners.find((runner) => runner.repository === repository);
  if (existing?.projectIds.includes(projectId)) return existing.id;
  if (existing) {
    await command('updateRunner', {
      runnerId: existing.id,
      revision: existing.revision,
      name: existing.name,
      maxConcurrent: existing.maxConcurrent,
      enabled: existing.enabled,
      tags: existing.tags,
      projectIds: [...existing.projectIds, projectId],
      accessMode: existing.accessMode,
      draining: existing.draining,
    });
    return existing.id;
  }
  const local = state.environments.find((value) => value.kind === 'local' && value.enabled);
  const created = await command('registerRunner', {
    ...(local ? { environmentId: local.id } : { kind: 'local' as const }),
    name: repository.split(/[\\/]/).filter(Boolean).at(-1) ?? 'This computer',
    repository,
    projectIds: [projectId],
  });
  return created.result.id;
}
