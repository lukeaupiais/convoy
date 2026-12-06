import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExecution } from '../../apps/daemon/src/modules/execution/index.mjs';

function fixture(accessMode = 'contained', authorizeFullSystem) {
  const project = {
    id: 'project',
    revision: 1,
    placement: { mode: 'none' },
    executionProfile: 'ask',
  };
  const state = { sessions: {}, runners: [], projects: [project], tickets: [] };
  const catalog = {
    project: (id) => {
      if (id !== project.id) throw new Error('Project not found.');
      return project;
    },
    ticket: () => undefined,
    assertEditable: () => {},
  };
  const execution = createExecution({
    state,
    catalog,
    workExecution: { hasFixedWork: () => false, clearPlacement: () => {} },
    event: () => {},
    save: async () => {},
    execute: async (_runner, request) =>
      request.action === 'probe'
        ? {
            repository: request.repository,
            tools: ['read_file', 'write_file', 'shell'],
            shell: true,
          }
        : request.action === 'provision'
          ? { path: `/repo/${request.workspaceId}`, branch: request.workspaceId }
          : undefined,
    authorizeFullSystem,
  });
  return { execution, project, state, accessMode };
}

test('execution profiles keep sandbox authority, approval and reviewer independent', async () => {
  const { execution, project } = fixture();
  await execution.command({
    action: 'setExecutionProfile',
    projectId: project.id,
    revision: project.revision,
    profile: 'auto',
  });
  const session = { id: 'chat', projectId: project.id };
  const grant = execution.policy.resolve(session);
  assert.equal(grant.envelope.isolation, 'workspace');
  assert.equal(grant.approval.reviewer, 'policy');
  assert.equal(
    execution.policy.decision(session, { name: 'shell' }, { approval: 'ask' }).decision,
    'allow',
  );
  const business = execution.policy.decision(
    session,
    { name: 'create_ticket' },
    { approval: 'ask' },
  );
  assert.equal(business.decision, 'ask');
  assert.equal(business.reviewer, 'user');
});

test('scheduler limits are owned and projected per organization', async () => {
  const { execution } = fixture();
  await execution.command({ action: 'setScheduler', organizationId: 'org-a', maxConcurrent: 2 });
  await execution.command({ action: 'setScheduler', organizationId: 'org-b', maxConcurrent: 7 });
  assert.equal(
    execution.snapshot({ scope: { organizationId: 'org-a' } }).scheduler.maxConcurrent,
    2,
  );
  assert.equal(
    execution.snapshot({ scope: { organizationId: 'org-b' } }).scheduler.maxConcurrent,
    7,
  );
  assert.equal(
    execution.snapshot({ scope: { organizationId: 'personal' } }).scheduler.maxConcurrent,
    4,
  );
});

test('workflow composition limits keep organization and project ceilings separate', async () => {
  const state = { sessions: {}, runners: [], projects: [
    { id: 'inventory', organizationId: 'org-a' },
    { id: 'publication', organizationId: 'org-a' },
    { id: 'other-org', organizationId: 'org-b' },
  ], tickets: [] };
  const catalog = { project: id => state.projects.find(value => value.id === id), ticket: () => undefined, assertEditable: () => {} };
  const execution = createExecution({ state, catalog, workExecution: { hasFixedWork: () => false, clearPlacement: () => {} }, save: async () => {} });
  const defaults = execution.workflowComposition.resolveWorkflowCompositionLimits('org-a', 'inventory');
  assert.deepEqual(defaults.effective, {
    maxDescendantRuns: 128, maxMapItems: 100, maxConcurrentChildren: 8,
    maxDeadlineMs: 604_800_000, maxActiveDescendantRuns: 32,
    maxActiveDescendantsPerRoot: 8,
  });
  const orgLimits = { ...defaults.organization.limits, maxActiveDescendantRuns: 12, maxDescendantRuns: 64 };
  await execution.command({ action: 'setWorkflowCompositionPolicy', organizationId: 'org-a', baseRevision: 0, limits: orgLimits });
  const projectLimits = { ...orgLimits, maxActiveDescendantRuns: 3, maxDescendantRuns: 20 };
  await execution.command({ action: 'setWorkflowCompositionPolicy', organizationId: 'org-a', projectId: 'inventory', baseRevision: 0, limits: projectLimits });
  assert.deepEqual(execution.workflowComposition.resolveWorkflowCompositionLimits('org-a', 'inventory').effective, projectLimits);
  assert.deepEqual(execution.workflowComposition.resolveWorkflowCompositionLimits('org-a', 'publication').effective, orgLimits,
    'one project override does not lower the organization ceiling for another project');
  assert.equal(execution.workflowComposition.resolveWorkflowCompositionLimits('org-b', 'other-org').effective.maxActiveDescendantRuns, 32);
  await assert.rejects(execution.command({ action: 'setWorkflowCompositionPolicy', organizationId: 'org-a', projectId: 'publication', baseRevision: 0,
    limits: { ...orgLimits, maxActiveDescendantRuns: 13 } }), /cannot exceed organization/);
  await assert.rejects(execution.command({ action: 'setWorkflowCompositionPolicy', organizationId: 'org-a', baseRevision: 1,
    limits: { ...orgLimits, maxDescendantRuns: 10 } }), /cannot be reduced below an existing project policy/);
  const scoped = execution.snapshot({ scope: { organizationId: 'org-a', projectIds: ['inventory'] } }).workflowCompositionPolicies;
  assert.deepEqual(Object.keys(scoped.projects), ['inventory']);
});

test('stored workflow composition limits fail closed when durable policy data is malformed', async () => {
  const state = { sessions: {}, runners: [], projects: [{ id: 'project-a', organizationId: 'org-a' }], tickets: [] };
  const catalog = { project: id => state.projects.find(value => value.id === id), ticket: () => undefined, assertEditable: () => {} };
  const execution = createExecution({ state, catalog, workExecution: { hasFixedWork: () => false, clearPlacement: () => {} }, save: async () => {} });
  const defaults = execution.workflowComposition.resolveWorkflowCompositionLimits('org-a', 'project-a').effective;
  state.workflowCompositionPolicies.organizations['org-a'] = { revision: 0, limits: { ...defaults, maxDescendantRuns: Number.NaN } };
  assert.throws(() => execution.workflowComposition.resolveWorkflowCompositionLimits('org-a', 'project-a'), /Stored organization composition policy maxDescendantRuns/);
  state.workflowCompositionPolicies.organizations['org-a'] = undefined;
  state.workflowCompositionPolicies.projects['project-a'] = { organizationId: 'org-a', revision: 1, limits: { ...defaults, maxDescendantRuns: Number.POSITIVE_INFINITY } };
  assert.throws(() => execution.workflowComposition.resolveWorkflowCompositionLimits('org-a', 'project-a'), /Stored project composition policy maxDescendantRuns/);
});

test('organization policy denial stops full system placement before runner dispatch', async () => {
  let decisions = 0;
  const { execution, project, state } = fixture('trusted', async (_session, profileId) => {
    decisions++;
    assert.equal(profileId, 'full-access');
    return { effect: 'deny', reason: 'organization-policy' };
  });
  const runner = await execution.command({
    action: 'registerRunner',
    name: 'Trusted',
    kind: 'local',
    repository: '/repo',
    projectIds: [project.id],
    accessMode: 'trusted',
  });
  project.executionProfile = 'full-access';
  project.placement = { mode: 'pinned', runnerId: runner.id };
  const session = { id: 'denied', projectId: project.id, placement: project.placement };
  state.sessions[session.id] = session;
  const prepared = await execution.prepare(session);
  assert.match(prepared.reason, /Organization policy/);
  assert.equal(session.assignment, undefined);
  assert.equal(decisions, 1);
});

test('a full-access-ask profile does not satisfy an organization policy ask decision', async () => {
  const { execution, project, state } = fixture('trusted', async (_session, profileId) => {
    assert.equal(profileId, 'full-access-ask');
    return { effect: 'ask', reason: 'organization-policy' };
  });
  const runner = await execution.command({
    action: 'registerRunner',
    name: 'Trusted',
    kind: 'local',
    repository: '/repo',
    projectIds: [project.id],
    accessMode: 'trusted',
  });
  project.executionProfile = 'full-access-ask';
  project.placement = { mode: 'pinned', runnerId: runner.id };
  const session = { id: 'ask-denied', projectId: project.id, placement: project.placement };
  state.sessions[session.id] = session;
  const prepared = await execution.prepare(session);
  assert.match(prepared.reason, /Organization policy/);
  assert.equal(session.assignment, undefined);
});

test('host profiles require trusted runner attestation and assignments pin the grant digest', async () => {
  const { execution, project, state } = fixture();
  const contained = await execution.command({
    action: 'registerRunner',
    name: 'Contained',
    kind: 'local',
    repository: '/repo',
    projectIds: [project.id],
  });
  await execution.command({
    action: 'setExecutionProfile',
    projectId: project.id,
    revision: project.revision,
    profile: 'full-access',
  });
  assert.equal(execution.policy.supports(contained, 'full-access'), false);
  const trusted = await execution.command({
    action: 'registerRunner',
    name: 'Trusted',
    kind: 'local',
    repository: '/repo',
    projectIds: [project.id],
    accessMode: 'trusted',
  });
  assert.equal(execution.policy.supports(trusted, 'full-access'), true);
  const pool = await execution.command({
    action: 'saveRunnerPool',
    name: 'All',
    runnerIds: [contained.id, trusted.id],
  });
  project.placement = { mode: 'pool', poolId: pool.id };
  const session = {
    id: 'chat',
    projectId: project.id,
    workspace: null,
    placement: structuredClone(project.placement),
  };
  state.sessions[session.id] = session;
  const prepared = await execution.prepare(session);
  assert.ok(prepared.runner, JSON.stringify(prepared));
  assert.equal(prepared.runner.id, trusted.id);
  assert.equal(session.executionGrant.profileId, 'full-access');
  assert.equal(session.assignment.policyDigest, session.executionGrant.digest);
});

test('dont-ask preserves exact-rule eligibility without opening an interactive prompt', () => {
  const { execution, project } = fixture();
  project.executionProfile = 'dont-ask';
  const outcome = execution.policy.decision(
    { id: 'chat', projectId: project.id },
    { name: 'shell' },
    { approval: 'ask' },
  );
  assert.equal(outcome.decision, 'ask');
  assert.equal(outcome.interactive, false);
});

test('Files, Internet and Approvals settings resolve to grants, named profiles keep their IDs', async () => {
  const { execution, project } = fixture();
  await execution.command({ action: 'setExecutionProfile', projectId: project.id, revision: project.revision, profile: 'edit/off/ask' });
  assert.equal(project.executionProfile, 'ask', 'settings that match a profile store its ID');
  await execution.command({ action: 'setExecutionProfile', projectId: project.id, revision: project.revision, profile: 'edit/sites/never' });
  assert.equal(project.executionProfile, 'edit/sites/never');
  await execution.command({ action: 'addApprovedSite', projectId: project.id, revision: project.revision, site: 'Registry.npmjs.org' });
  const session = { id: 'chat', projectId: project.id, approvedSites: ['pypi.org'] };
  const grant = execution.policy.resolve(session);
  assert.equal(grant.envelope.isolation, 'workspace');
  assert.deepEqual(grant.envelope.network, { mode: 'allowlist', allowedDomains: ['pypi.org', 'registry.npmjs.org'] });
  assert.equal(grant.approval.reviewer, 'none');
  assert.equal(execution.policy.decision(session, { name: 'shell' }, { approval: 'ask' }).decision, 'allow');
  assert.deepEqual(execution.policy.access(session), { files: 'edit', internet: 'sites', approvals: 'never' });
  await assert.rejects(
    execution.command({ action: 'addApprovedSite', projectId: project.id, revision: project.revision, site: 'not a site' }),
    /Enter a site/,
  );
  const readOnly = execution.policy.resolve({ id: 'r', projectId: project.id, executionProfile: 'read/on/auto' });
  assert.equal(readOnly.envelope.filesystem.workspace, 'read-only');
  assert.equal(readOnly.envelope.process.commands, false);
});

test('a project limit caps its default and lowers a default above it', async () => {
  const { execution, project } = fixture();
  await execution.command({ action: 'setExecutionProfile', projectId: project.id, revision: project.revision, profile: 'edit/on/auto' });
  await execution.command({
    action: 'setAgentAccessLimit',
    projectId: project.id,
    revision: project.revision,
    accessLimit: { files: 'edit', internet: 'sites', approvals: 'ask' },
  });
  assert.equal(project.executionProfile, 'edit/sites/ask');
  await assert.rejects(
    execution.command({ action: 'setExecutionProfile', projectId: project.id, revision: project.revision, profile: 'edit/on/ask' }),
    /above this project’s limit/,
  );
});

test('contained runners take internet work only when they can give it', async () => {
  const { execution, project } = fixture();
  const runner = await execution.command({ action: 'registerRunner', name: 'Contained', kind: 'local', repository: '/repo', projectIds: [project.id] });
  assert.equal(execution.policy.supports(runner, 'edit/off/ask'), true);
  assert.equal(execution.policy.supports(runner, 'edit/on/ask'), false);
  runner.capabilities = { ...runner.capabilities, sandboxNetwork: ['host', 'allowlist'] };
  assert.equal(execution.policy.supports(runner, 'edit/on/ask'), true);
  assert.equal(execution.policy.supports(runner, 'computer/on/auto'), false);
});

test('a chat in a verify project inspects instead of needing a verification runtime', async () => {
  const { execution, project } = fixture();
  project.executionProfile = 'verify';
  const chat = { id: 'chat', projectId: project.id };
  assert.equal(execution.policy.resolve(chat).profileId, 'inspect');
  assert.throws(
    () => execution.policy.resolve({ id: 'run', projectId: project.id, workflow: { nodes: [] } }),
    /published verification runtime/,
  );
  const pinned = { id: 'pinned', projectId: project.id, workflow: { nodes: [] }, runtimeSelection: { id: 'rt' } };
  assert.equal(execution.policy.resolve(pinned).profileId, 'verify');
  assert.equal(execution.policy.resolve({ ...chat, executionProfile: 'ask' }).profileId, 'ask');
});
