import { createHash } from 'node:crypto';
import { accessDefinition, accessFromId, accessId, isAccessId } from './agent-access.mjs';

const PROFILE_IDS = [
  'plan',
  'inspect',
  'verify',
  'ask',
  'edit',
  'auto',
  'dont-ask',
  'full-access-ask',
  'full-access',
  'deny',
];

const profiles = {
  verify: profile('verify', 'Run checks in a throwaway copy', 'workspace', 'read-only', 'private',
    { edits: 'allow', commands: 'allow', otherMutations: 'deny' }, 'none'),
  inspect: profile(
    'inspect',
    'Read and run read-only commands',
    'workspace',
    'read-only',
    'none',
    { edits: 'deny', commands: 'allow', otherMutations: 'deny' },
    'none',
  ),
  plan: profile('plan', 'Read only', 'workspace', 'read-only', 'none', {
    edits: 'deny',
    commands: 'deny',
    otherMutations: 'deny',
  }),
  ask: profile('ask', 'Ask before changes', 'workspace', 'read-write', 'none', {
    edits: 'ask',
    commands: 'ask',
    otherMutations: 'ask',
  }),
  edit: profile('edit', 'Edit freely, ask before commands', 'workspace', 'read-write', 'none', {
    edits: 'allow',
    commands: 'ask',
    otherMutations: 'ask',
  }),
  auto: profile(
    'auto',
    'Edit and run, checked automatically',
    'workspace',
    'read-write',
    'none',
    {
      edits: 'allow',
      commands: 'allow',
      otherMutations: 'ask',
    },
    'policy',
  ),
  'dont-ask': profile(
    'dont-ask',
    'Never ask, skip what needs approval',
    'workspace',
    'read-write',
    'none',
    {
      edits: 'ask',
      commands: 'ask',
      otherMutations: 'ask',
    },
    'none',
  ),
  'full-access-ask': profile('full-access-ask', 'Full computer access, ask first', 'host', 'host', 'host', {
    edits: 'ask',
    commands: 'ask',
    otherMutations: 'ask',
  }),
  'full-access': profile(
    'full-access',
    'Full computer access, never ask',
    'host',
    'host',
    'host',
    { edits: 'allow', commands: 'allow', otherMutations: 'allow' },
    'none',
  ),
  deny: profile(
    'deny',
    'Can’t run anything',
    'none',
    'none',
    'none',
    {
      reads: 'deny',
      edits: 'deny',
      commands: 'deny',
      otherMutations: 'deny',
    },
    'none',
  ),
};

function profile(id, name, isolation, workspace, network, decisions, reviewer = 'user') {
  return Object.freeze({
    id,
    name,
    revision: 1,
    envelope: Object.freeze({
      isolation,
      filesystem: Object.freeze({ workspace, extraRoots: [], protectedPaths: [] }),
      network: Object.freeze({ mode: network, allowedDomains: [] }),
      credentials: Object.freeze({ mode: isolation === 'host' ? 'host' : 'none' }),
      process: Object.freeze({
        commands: isolation !== 'none' && id !== 'plan',
        background: isolation !== 'none' && !['plan', 'inspect', 'verify'].includes(id),
        terminal: isolation !== 'none' && !['plan', 'inspect', 'verify'].includes(id),
      }),
    }),
    approval: Object.freeze({
      reviewer,
      reads: decisions.reads ?? 'allow',
      edits: decisions.edits,
      commands: decisions.commands,
      otherMutations: decisions.otherMutations,
    }),
  });
}

const clone = (value) => structuredClone(value);
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const editTools = new Set(['write_file', 'apply_patch']);
const commandTools = new Set(['shell', 'start_command', 'send_command_input', 'stop_command']);

export function executionProfile(value = 'ask', inherit = false) {
  if (inherit && value === 'inherit') return value;
  if (isAccessId(value)) return accessId(accessFromId(value));
  if (!PROFILE_IDS.includes(value)) throw new Error('Unknown execution profile.');
  return value;
}

const definitionFor = (id) => profiles[id] ?? accessDefinition(id);

/**
 * Execution policy is a deep module: callers select a profile, resolve a grant,
 * ask for one tool decision, or test runner eligibility. Profile composition and
 * precedence stay local to this implementation.
 */
export function createExecutionPolicy({ state, catalog }) {
  for (const project of state.projects ?? []) project.executionProfile ??= 'ask';
  for (const ticket of state.tickets ?? []) ticket.executionProfile ??= 'inherit';

  function selected(session) {
    if (session.executionGrant) return session.executionGrant.profileId;
    const ticket = catalog.ticket(session.activeTicketId ?? session.id);
    const project = catalog.project(ticket?.projectId ?? session.projectId ?? state.projects[0].id);
    const requested = session.executionProfile ?? ticket?.executionProfile ?? 'inherit';
    if (requested !== 'inherit') return executionProfile(requested);
    const inherited = project.executionProfile ?? 'ask';
    // Verify needs a runtime pinned by a workflow; a plain chat has none, so it reads instead.
    if (inherited === 'verify' && !session.workflow && !session.runtimeSelection) return 'inspect';
    return executionProfile(inherited);
  }

  function approvedSites(session) {
    const ticket = catalog.ticket(session.activeTicketId ?? session.id);
    const project = catalog.project(ticket?.projectId ?? session.projectId ?? state.projects[0].id);
    return [...new Set([...(project.approvedSites ?? []), ...(session.approvedSites ?? [])])].sort();
  }

  function resolve(session, runner) {
    const definition = definitionFor(selected(session));
    const grant = {
      version: 1,
      profileId: definition.id,
      profileRevision: definition.revision,
      runnerId: runner?.id,
      environmentId: runner?.environmentId,
      envelope: clone(definition.envelope),
      approval: clone(definition.approval),
    };
    if (grant.envelope.network.mode === 'allowlist')
      grant.envelope.network.allowedDomains = approvedSites(session);
    if (definition.id === 'verify') {
      if (!session.runtimeSelection) throw new Error('Select a published verification runtime before assignment.');
      grant.runtime = clone(session.runtimeSelection);
    }
    grant.digest = digest(grant);
    return grant;
  }

  function supports(runner, profileId) {
    const definition = definitionFor(executionProfile(profileId));
    if (definition.envelope.isolation === 'none') return false;
    const network = runner.capabilities?.enforcement?.network;
    const mode = definition.envelope.network.mode;
    if (
      definition.envelope.isolation === 'workspace' && ['host', 'allowlist'].includes(mode)
        ? !runner.capabilities?.sandboxNetwork?.includes(mode)
        : Array.isArray(network) && !network.includes(mode)
    )
      return false;
    if (profileId === 'verify' && runner.capabilities?.verification !== true) return false;
    if (
      profileId === 'inspect' &&
      (runner.capabilities?.inspection !== true ||
        runner.capabilities?.executionDescriptorVersion !== 1)
    )
      return false;
    const isolation = runner.capabilities?.enforcement?.isolation;
    if (Array.isArray(isolation))
      return (
        runner.capabilities.enforcement.failClosed === true &&
        isolation.includes(definition.envelope.isolation)
      );
    return definition.envelope.isolation !== 'host' || runner.accessMode === 'trusted';
  }

  function toolRestriction(session, name) {
    const grant = session.executionGrant ?? resolve(session);
    const e = grant.envelope;
    if (grant.profileId === 'verify' && !['read_file','write_file','shell','inspect_repository','read_command_output','submit_step','load_skill','read_skill_resource','request_input','record_proof'].includes(name)) return 'Tool cannot enforce the runtime boundary';
    if (editTools.has(name) && grant.profileId !== 'verify' && !['read-write', 'host'].includes(e.filesystem.workspace))
      return 'Execution grant denies workspace writes';
    if (['shell', 'start_command'].includes(name) && !e.process.commands)
      return 'Execution grant denies commands';
    if (name === 'start_command' && !e.process.background)
      return 'Execution grant denies background commands';
    return '';
  }
  function readOnlyShell(session) {
    const grant = session.executionGrant;
    const e = grant?.envelope;
    const runner = state.runners?.find((r) => r.id === session.runnerId);
    return !!(
      runner &&
      e &&
      supports(runner, grant.profileId) &&
      e.isolation === 'workspace' &&
      e.filesystem.workspace === 'read-only' &&
      e.filesystem.extraRoots.length === 0 &&
      e.network.mode === 'none' &&
      e.credentials.mode === 'none' &&
      e.process.commands &&
      session.assignment?.policyDigest === grant.digest &&
      session.assignment.state === 'running'
    );
  }
  function decision(session, call, toolDefinition) {
    const grant = session.executionGrant ?? resolve(session);
    const approval = grant.approval;
    const category =
      toolDefinition?.approval !== 'ask'
        ? 'reads'
        : editTools.has(call.name)
          ? 'edits'
          : commandTools.has(call.name)
            ? 'commands'
            : 'otherMutations';
    const value = toolRestriction(session, call.name) ? 'deny' : approval[category];
    // Automatic review covers edits and commands; other changes still come to you.
    const reviewer =
      approval.reviewer === 'policy' && category === 'otherMutations' ? 'user' : approval.reviewer;
    return {
      decision: value,
      reviewer,
      interactive: value === 'ask' && reviewer !== 'none',
      category,
      profileId: grant.profileId,
      policyDigest: grant.digest,
    };
  }

  return {
    toolRestriction,
    readOnlyShell,
    workflowRestriction(session, step, shellAvailable) {
      if (session.executionGrant?.profileId !== 'inspect') return '';
      if (step?.artifact?.path)
        return 'This workflow requires a repository artifact; inspect cannot write it. Use separate development work with a writable grant.';
      if (step?.requiresCheck && !shellAvailable)
        return 'Required workflow check has no permitted shell under this profile.';
      return '';
    },
    /** The Files, Internet and Approvals settings in effect for a session. */
    access: (session) => accessFromId(selected(session)),
    approvedSites,
    selected,
    resolve,
    supports,
    decision,
  };
}
