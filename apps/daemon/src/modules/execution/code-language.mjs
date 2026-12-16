import { requiredText } from '../../shared/validation.mjs';

export const codeLanguageCommands = [
  'openLanguageServer',
  'sendLanguageServer',
  'readLanguageServer',
  'stopLanguageServer',
];

// The languages the runner knows a server for; see packages/runner/src/language-servers.mjs.
const LANGUAGES = new Set(['typescript', 'json', 'css', 'html', 'yaml', 'python', 'go', 'rust']);
const MAX_BATCH = 64;
const MAX_BATCH_CHARS = 4_000_000;

/**
 * Relays Language Server Protocol messages between Code's editor and the language servers
 * running beside the person's own code workspace, as the terminal relays keystrokes.
 */
export function createCodeLanguage({ languageServer, codePlugin }) {
  const serverId = (value) => {
    if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw new Error('Invalid language server ID.');
    return value;
  };
  return {
    handles: (action) => codeLanguageCommands.includes(action),
    async command(session, input) {
      if (session.kind !== 'code') throw new Error('Language servers run in your own code workspace.');
      if (!session.workspace) throw new Error('This workspace isn’t ready yet. Open Code again.');
      if (session.assignment?.state === 'uncertain')
        throw new Error('Confirm what happened on the original runner before using this workspace.');
      if (input.action === 'openLanguageServer') {
        if (input.plugin !== undefined) {
          const { pluginId, server } = input.plugin ?? {};
          const plugin = codePlugin(session, requiredText(pluginId, 'Plugin', 80));
          if (!plugin.code?.languageServers?.some((item) => item.name === server))
            throw new Error('This plugin has no such language server.');
          return languageServer(session, {
            action: 'language_start',
            language: requiredText(input.language, 'Language', 40),
            plugin: { name: plugin.name, digest: plugin.digest, server },
          });
        }
        const language = requiredText(input.language, 'Language', 40);
        if (!LANGUAGES.has(language)) throw new Error(`Code has no language server for ${language}.`);
        return languageServer(session, { action: 'language_start', language });
      }
      if (input.action === 'sendLanguageServer') {
        const { messages } = input;
        if (
          !Array.isArray(messages) ||
          !messages.length ||
          messages.length > MAX_BATCH ||
          !messages.every((value) => typeof value === 'string') ||
          messages.reduce((size, value) => size + value.length, 0) > MAX_BATCH_CHARS
        )
          throw new Error('Send 1 to 64 language server messages at a time.');
        return languageServer(session, { action: 'language_send', serverId: serverId(input.serverId), messages });
      }
      if (input.action === 'readLanguageServer') {
        const cursor = input.cursor ?? 0;
        const waitMs = input.waitMs ?? 0;
        if (!Number.isInteger(cursor) || cursor < 0 || !Number.isInteger(waitMs) || waitMs < 0 || waitMs > 25_000)
          throw new Error('Invalid language server cursor or wait.');
        return languageServer(session, { action: 'language_read', serverId: serverId(input.serverId), cursor, waitMs });
      }
      return languageServer(session, { action: 'language_stop', serverId: serverId(input.serverId) });
    },
  };
}
