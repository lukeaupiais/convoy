import { createVerificationRuntimes } from './verification-runtimes.mjs';
import { createPlacement } from './placement.mjs';
import { createExecutionPolicy } from './policy.mjs';
import { createEnvironmentAccess } from './access.mjs';
import { createRunnerEnrollment } from './enrollment.mjs';
import { createChannelGrants } from './channel-grants.mjs';
import { createRunnerChannelAuthorization } from './runner-channel-authorization.mjs';
import { createCapacity } from './capacity.mjs';
import { createWorkflowCompositionPolicy } from './workflow-composition-policy.mjs';
import { dataQueryCommand, projectDatabase } from './code-data.mjs';

const commands = [
  'publishRuntimeDefinition',
  'connectRemote',
  'registerRunner',
  'probeRunner',
  'saveEnvironment',
  'saveRunnerPool',
  'updateRunner',
  'setPlacement',
  'setExecutionProfile',
  'setAgentAccessLimit',
  'addApprovedSite',
  'removeApprovedSite',
  'setScheduler',
  'setWorkflowCompositionPolicy',
  'setProjectDatabase',
  'saveDataQuery',
  'deleteDataQuery',
];

/**
 * Execution owns runner registration, placement policy, and scheduling state.
 * Session lifecycle commands are a separate, session-owned interface because
 * they require an already-authorized session lease.
 */
export function createExecution(dependencies) {
  const policy = createExecutionPolicy(dependencies);
  const verification = createVerificationRuntimes(dependencies);
  const access = createEnvironmentAccess(dependencies);
  const capacity = createCapacity({ ...dependencies, provider: dependencies.capacityProvider });
  const placement = createPlacement({ ...dependencies, policy, access, capacity });
  const enrollment = createRunnerEnrollment(dependencies);
  const channelGrants = createChannelGrants(dependencies);
  const runnerChannels = createRunnerChannelAuthorization({ enrollment, channelGrants });
  const workflowComposition = createWorkflowCompositionPolicy(dependencies);
  return {
    id: 'execution',
    commands,
    placement,
    verification,
    policy,
    access,
    enrollment,
    channelGrants,
    runnerChannels,
    capacity,
    workflowComposition,
    snapshot({ scope } = {}) {
      const value = {
        ...placement.snapshot(),
        runners: placement.snapshot().runners.map((runner) => ({
          ...runner,
          ...(runner.machineIdentity
            ? {
                machineIdentity: Object.fromEntries(
                  Object.entries(runner.machineIdentity).filter(
                    ([key]) => key !== 'credentialDigest',
                  ),
                ),
              }
            : {}),
        })),
        executionProfiles: policy.profiles(),
        runtimeDefinitions: verification.snapshot(),
        runnerEnrollments: (dependencies.state.runnerEnrollments ?? []).map(
          ({ tokenDigest: _secret, ...value }) => structuredClone(value),
        ),
        channelGrants: (dependencies.state.channelGrants ?? []).map(
          ({ tokenDigest: _secret, actorKey: _actorKey, ...value }) => structuredClone(value),
        ),
        capacityRequests: capacity.requests(),
        capacityStatuses: capacity.statuses(),
        workflowCompositionPolicies: workflowComposition.snapshot(scope),
      };
      if (!scope) return value;
      const organizationId = scope.organizationId;
      const environmentIds = new Set(
        value.environments
          .filter((environment) => environment.organizationId === organizationId)
          .map((environment) => environment.id),
      );
      return {
        ...value,
        runtimeDefinitions: value.runtimeDefinitions.filter(d => d.organizationId === organizationId && (!scope.projectIds || scope.projectIds.includes(d.projectId))),
        scheduler: dependencies.state.schedulers?.[organizationId] ?? dependencies.state.scheduler,
        environments: value.environments.filter(
          (environment) => environment.organizationId === organizationId,
        ),
        runnerPools: value.runnerPools.filter((pool) => pool.organizationId === organizationId),
        environmentAccessBindings: value.environmentAccessBindings.filter(
          (binding) => binding.organizationId === organizationId,
        ),
        runnerEnrollments: value.runnerEnrollments.filter(
          (enrollment) => enrollment.organizationId === organizationId,
        ),
        channelGrants: value.channelGrants.filter(
          (grant) => grant.organizationId === organizationId,
        ),
        capacityRequests: value.capacityRequests.filter(
          (request) => request.organizationId === organizationId,
        ),
        capacityStatuses: value.capacityStatuses.filter(
          (status) => status.organizationId === organizationId,
        ),
        runners: value.runners.filter(
          (runner) =>
            runner.organizationId === organizationId && environmentIds.has(runner.environmentId),
        ),
      };
    },
    async command(command) {
      if (command.action === 'publishRuntimeDefinition') return verification.publish(command);
      if (command.action === 'setWorkflowCompositionPolicy') {
        const value = workflowComposition.saveWorkflowCompositionLimits(command);
        await dependencies.save?.();
        return value;
      }
      if (command.action === 'setProjectDatabase') {
        const project = dependencies.state.projects.find((value) => value.id === command.projectId);
        if (!project) throw new Error('Project not found.');
        if (project.revision !== command.revision)
          throw new Error('The project changed somewhere else. Reload first.');
        const database = projectDatabase(command.database ?? null);
        if (database) project.database = database;
        else delete project.database;
        project.revision++;
        await dependencies.save?.();
        return project;
      }
      if (command.action === 'saveDataQuery' || command.action === 'deleteDataQuery') {
        const project = dependencies.state.projects.find((value) => value.id === command.projectId);
        if (!project) throw new Error('Project not found.');
        const saved = dataQueryCommand(project, command);
        await dependencies.save?.();
        return saved;
      }
      return placement.command(command);
    },
    runnerSelection(session, runnerId) {
      const runner = dependencies.state.runners.find((candidate) => candidate.id === runnerId);
      if (!runner || !runner.online) throw new Error('Probe an available runner first.');
      if (
        !runner.projectIds.includes(session.projectId) ||
        !placement.env(runner.environmentId).enabled ||
        !runner.enabled ||
        !access.authorize(session, placement.env(runner.environmentId), 'use', {
          executionProfile: policy.selected(session),
          repository: runner.repository,
        }).allowed
      )
        throw new Error('Runner is disabled or not authorized for this project.');
      return { placement: placement.policy({ mode: 'pinned', runnerId: runner.id }) };
    },
    prepare(session) {
      return placement.prepare(session);
    },
    release(session) {
      return placement.release(session);
    },
  };
}
