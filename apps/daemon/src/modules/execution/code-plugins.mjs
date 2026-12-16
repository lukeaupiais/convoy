import { requiredText } from '../../shared/validation.mjs';

export const codePluginCommands = ['openPluginView'];

/**
 * What plugins add to Code (plugins-spec.md): views a plugin serves beside the code. The
 * plugin must be usable in this folder (codePlugin says why not), and the view one it declares.
 */
export function createCodePlugins({ codePlugin, openPluginView }) {
  return {
    handles: (action) => codePluginCommands.includes(action),
    async command(session, input) {
      if (session.kind !== 'code') throw new Error('Plugin views open in your own code workspace.');
      if (!session.workspace) throw new Error('This workspace isn’t ready yet. Open Code again.');
      const plugin = codePlugin(session, requiredText(input.pluginId, 'Plugin', 80));
      const view = requiredText(input.view, 'View', 40);
      if (!plugin.code?.views?.some((item) => item.id === view)) throw new Error('This plugin has no such view.');
      const page = input.path === undefined ? undefined : requiredText(input.path, 'View path', 2000);
      if (page !== undefined && !page.startsWith('/')) throw new Error('A view path starts with /.');
      return openPluginView(session, plugin, view, page);
    },
  };
}
