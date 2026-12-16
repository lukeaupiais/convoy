import { codeDataCommands, createCodeData } from './code-data.mjs';
import { codeFileCommands, createCodeFiles } from './code-files.mjs';
import { codeLanguageCommands, createCodeLanguage } from './code-language.mjs';
import { codePluginCommands, createCodePlugins } from './code-plugins.mjs';

const sessionCommands = [
  'resetVerificationRuntime',
  'readCommandOutput',
  'stopCommand',
  'openTerminal',
  'terminalStatus',
  'terminalConnection',
  'readTerminalOutput',
  'writeTerminal',
  'resizeTerminal',
  'stopTerminal',
  'renewChannelGrant',
  'revokeChannelGrant',
  ...codeFileCommands,
  ...codeDataCommands,
  ...codeLanguageCommands,
  ...codePluginCommands,
];

/** Lease-authorized retained-command and native-terminal operations. */
export function createExecutionSessionModule({
  sessionExecution,
  channelGrants,
  resetVerificationRuntime,
  project,
  codePlugin,
  secret,
  openPreview,
  openService,
  openPluginView,
  callPluginTool,
}) {
  const codeFiles = createCodeFiles({
    tool: sessionExecution.tool,
    asPerson: sessionExecution.asPerson,
    openPreview,
    openService,
  });
  const codeData = createCodeData({ asPerson: sessionExecution.asPerson, project, secret });
  const codeLanguage = createCodeLanguage({ languageServer: sessionExecution.languageServer, codePlugin });
  const codePlugins = createCodePlugins({ codePlugin, openPluginView, callPluginTool });
  return {
    id: 'execution',
    sessionCommands,
    async sessionCommand(session, command, context) {
      if(command.action==='resetVerificationRuntime') return resetVerificationRuntime(session,command);
      if (codeFiles.handles(command.action)) return codeFiles.command(session, command);
      if (codeData.handles(command.action)) return codeData.command(session, command);
      if (codeLanguage.handles(command.action)) return codeLanguage.command(session, command);
      if (codePlugins.handles(command.action)) return codePlugins.command(session, command);
      if (command.action === 'renewChannelGrant')
        return channelGrants.renew({
          id: command.id,
          revision: command.revision,
          actor: context.principal,
          session,
          expiresInSeconds: command.expiresInSeconds,
        });
      if (command.action === 'revokeChannelGrant')
        return channelGrants.revokeForSession({
          id: command.id,
          revision: command.revision,
          actor: context.principal,
          session,
        });
      const result = await sessionExecution.command(session, command);
      if (!result?.connection) return result;
      const issued = await channelGrants.issue({
        actor: context.principal,
        session,
        audience: 'terminal',
        terminalId: result.terminalId,
        permissions: ['attach', 'input', 'resize', 'read'],
      });
      return {
        ...result,
        connection: { ...result.connection, accessGrant: issued },
      };
    },
  };
}
