import { requiredText } from '../../shared/validation.mjs';

export const codePluginCommands = ['openPluginView', 'runPluginCommand'];

const PLACEHOLDER = /\$\{(file|line|symbol|workspaceFolder)\}/g;

/** Fills ${file}, ${line}, ${symbol} and ${workspaceFolder} in a command's arguments. */
export function commandArguments(value, context) {
  if (typeof value === 'string') return value.replace(PLACEHOLDER, (whole, name) => (context[name] === undefined ? '' : String(context[name])));
  if (Array.isArray(value)) return value.map((item) => commandArguments(item, context));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, commandArguments(item, context)]));
  return value;
}

/** The origin of the page that frames a view, which the view may post messages to. */
function pageOrigin(value) {
  const text = requiredText(value, 'Page origin', 200);
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('The page origin isn’t a web address.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== text) throw new Error('The page origin isn’t a web address.');
  return url.origin;
}

/**
 * Where a view opens: its declared page, told which page frames it (`host`) and which
 * folder is open (`workspace`), as the System view messages expect (plugins-spec.md).
 */
export function viewPage(path, { host, workspace }) {
  const url = new URL(path || '/', 'http://view');
  if (host) url.searchParams.set('host', host);
  if (workspace) url.searchParams.set('workspace', workspace);
  return `${url.pathname}${url.search}`;
}

/**
 * What plugins add to Code (plugins-spec.md): views a plugin serves beside the code, and
 * palette commands that call one of its tools. The plugin must be usable in this folder
 * (codePlugin says why not), and the view or command one it declares.
 */
export function createCodePlugins({ codePlugin, openPluginView, callPluginTool }) {
  return {
    handles: (action) => codePluginCommands.includes(action),
    async command(session, input) {
      if (session.kind !== 'code') throw new Error('Plugin views open in your own code workspace.');
      if (!session.workspace) throw new Error('This workspace isn’t ready yet. Open Code again.');
      const plugin = codePlugin(session, requiredText(input.pluginId, 'Plugin', 80));
      if (input.action === 'runPluginCommand') {
        const id = requiredText(input.command, 'Command', 40);
        const spec = plugin.codeCommands?.find((item) => item.id === id);
        if (!spec) throw new Error('This plugin has no such command.');
        const given = input.context && typeof input.context === 'object' ? input.context : {};
        const context = {
          workspaceFolder: session.workspace.path,
          ...(typeof given.file === 'string' && given.file.length <= 2000 ? { file: given.file } : {}),
          ...(Number.isInteger(given.line) && given.line > 0 ? { line: given.line } : {}),
          ...(typeof given.symbol === 'string' && given.symbol.length <= 200 ? { symbol: given.symbol } : {}),
        };
        return callPluginTool(session, plugin, spec, commandArguments(spec.arguments ?? {}, context));
      }
      const view = requiredText(input.view, 'View', 40);
      if (!plugin.code?.views?.some((item) => item.id === view)) throw new Error('This plugin has no such view.');
      const given = input.path === undefined ? undefined : requiredText(input.path, 'View path', 2000);
      if (given !== undefined && !given.startsWith('/')) throw new Error('A view path starts with /.');
      const host = input.host === undefined ? undefined : pageOrigin(input.host);
      return openPluginView(session, plugin, view, { path: given, host, workspace: session.workspace.path });
    },
  };
}
