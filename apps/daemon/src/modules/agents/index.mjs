export { createWorkspaceGuidance } from './workspace-guidance.mjs';
export { createPromptContext, instructionScopeOrder } from './prompt-context.mjs';

const sessionCommands = ['decide', 'answerQuestion', 'refreshWorkspaceGuidance', 'setChatAccess', 'closeBrowser'];
const commands = ['probeModel', 'removeApprovalRule'];

export function migrateAgentState(state) {
  state.modelChecks ??= {};
  state.approvalRules ??= [];
}

/** Lease-authorized human responses to a model turn's approval or question. */
export function createAgentModule({ state, agentTurns, chatAccess, closeBrowser, probeModel, refreshWorkspaceGuidance }) {
  migrateAgentState(state);
  return {
    id: 'agents',
    commands,
    sessionCommands,
    async command(command, { validateClient }) {
      validateClient(command.client);
      if (command.action === 'probeModel') return probeModel(command.model);
      const before = state.approvalRules.length;
      state.approvalRules = state.approvalRules.filter((rule) => rule.id !== command.ruleId);
      if (state.approvalRules.length === before) throw new Error('Approval rule not found.');
      return undefined;
    },
    sessionCommand(session, command, context) {
      if (command.action === 'setChatAccess') return chatAccess.set(session, command);
      if (command.action === 'closeBrowser') return closeBrowser(session);
      if (command.action === 'refreshWorkspaceGuidance')
        return refreshWorkspaceGuidance(session, command, context);
      return command.action === 'decide'
        ? agentTurns.decide(session, command, context?.principal)
        : agentTurns.answer(session, command);
    },
  };
}
