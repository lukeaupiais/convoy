export { createWorkspaceGuidance } from './workspace-guidance.mjs';
export { createAgentMemory, migrateMemoryState, LEARN_NOTE } from './memory.mjs';
export { createPromptContext, instructionScopeOrder } from './prompt-context.mjs';

const sessionCommands = ['decide', 'answerQuestion', 'refreshWorkspaceGuidance', 'setChatAccess', 'closeBrowser', 'setChatConnector', 'openPluginWidget', 'callPluginWidgetTool', 'controlBrowser', 'browserInput', 'setChatOptions', 'askAside', 'suggestNext'];
const memoryCommands = ['saveMemory', 'deleteMemory', 'restoreMemory', 'keepMemorySuggestion', 'dismissMemorySuggestion', 'setMemoryPolicy'];
const commands = ['probeModel', 'removeApprovalRule', ...memoryCommands];

export function migrateAgentState(state) {
  state.modelChecks ??= {};
  state.approvalRules ??= [];
  // A chat's browser doesn't outlive the daemon.
  for (const session of Object.values(state.sessions ?? {})) delete session.browser;
}

/** Lease-authorized human responses to a model turn's approval or question. */
export function createAgentModule({ state, memory, save, setOptions, askAside, suggestNext, agentTurns, chatAccess, closeBrowser, setConnector, pluginWidgets, controlBrowser, browserInput, probeModel, refreshWorkspaceGuidance }) {
  migrateAgentState(state);
  return {
    id: 'agents',
    commands,
    sessionCommands,
    async command(command, { validateClient, principal }) {
      validateClient(command.client);
      if (command.action === 'probeModel') return probeModel(command.model);
      if (memoryCommands.includes(command.action)) {
        const result = memory.command(command, principal);
        await save();
        return structuredClone(result);
      }
      const before = state.approvalRules.length;
      state.approvalRules = state.approvalRules.filter((rule) => rule.id !== command.ruleId);
      if (state.approvalRules.length === before) throw new Error('Approval rule not found.');
      return undefined;
    },
    sessionCommand(session, command, context) {
      if (command.action === 'setChatAccess') return chatAccess.set(session, command);
      if (command.action === 'closeBrowser') return closeBrowser(session);
      if (command.action === 'setChatConnector') return setConnector(session, command.pluginId, command.on);
      if (command.action === 'openPluginWidget') return pluginWidgets.open(session, command.callId);
      if (command.action === 'callPluginWidgetTool') return pluginWidgets.call(session, command);
      if (command.action === 'controlBrowser') return controlBrowser(session, command.take);
      if (command.action === 'browserInput') return browserInput(session, command);
      if (command.action === 'setChatOptions') return setOptions(session, command);
      if (command.action === 'askAside') return askAside(session, command);
      if (command.action === 'suggestNext') return suggestNext(session);
      if (command.action === 'refreshWorkspaceGuidance')
        return refreshWorkspaceGuidance(session, command, context);
      return command.action === 'decide'
        ? agentTurns.decide(session, command, context?.principal)
        : agentTurns.answer(session, command);
    },
    snapshot: ({ scope } = {}) => memory.snapshot(scope),
  };
}
