import { posix } from 'node:path';

/** Convoy's tools under the names Claude Code hooks match on. */
const CLAUDE_NAMES = {
  shell: 'Bash', start_command: 'Bash', read_file: 'Read', write_file: 'Write', apply_patch: 'Edit',
  search_files: 'Grep', list_files: 'Glob', web_search: 'WebSearch', read_page: 'WebFetch',
};

/** The tool name and input a Claude Code hook expects for one of Convoy's tool calls. */
export function hookTool(session, call, toolDefinition) {
  const extension = toolDefinition?.extension;
  if (extension?.adapter === 'plugin-mcp')
    return { tool_name: `mcp__plugin_${extension.id}_${extension.server}__${extension.tool}`, tool_input: call.arguments ?? {} };
  const args = call.arguments ?? {};
  const file = typeof args.path === 'string' && session.workspace
    ? { file_path: posix.resolve(session.workspace.path, session.workingDirectory ?? '.', args.path) } : {};
  return { tool_name: CLAUDE_NAMES[call.name] ?? call.name, tool_input: { ...args, ...file } };
}

/**
 * Runs the hooks of enabled plugins on a session's runner around its agent's
 * tool calls. A hook can block a call or make it ask first; it can't skip an
 * approval Convoy would ask for. Hooks run where the plugin's files are.
 */
export function createPluginHooks({ state, runners, organizationOf }) {
  function plugins(session, event) {
    if (!session.runnerId) return [];
    const organizationId = organizationOf(session);
    return (state.plugins ?? []).filter((plugin) =>
      plugin.enabled && plugin.places?.agents !== false && plugin.organizationId === organizationId && plugin.runnerId === session.runnerId &&
      !session.pluginsOff?.includes(plugin.id) && plugin.hooks?.includes(event));
  }
  async function run(session, event, input) {
    const found = plugins(session, event);
    const result = { decision: undefined, reasons: [], context: [], errors: [] };
    if (!found.length) return result;
    const runner = state.runners.find((item) => item.id === session.runnerId);
    const rank = { allow: 1, ask: 2, deny: 3 };
    for (const plugin of found) {
      const answer = await runners.pluginStore(runner, {
        operation: 'hook', name: plugin.name, digest: plugin.digest, event,
        input: { session_id: String(session.id), ...input },
        ...(session.workspace?.path ? { workingDirectory: posix.resolve(session.workspace.path, session.workingDirectory ?? '.') } : {}),
      }).catch((error) => ({ errors: [error.message] }));
      if (answer.decision && (!result.decision || rank[answer.decision] > rank[result.decision])) result.decision = answer.decision;
      const label = plugin.displayName ?? plugin.name;
      result.reasons.push(...(answer.reasons ?? []).map((reason) => `${label}: ${reason}`));
      result.context.push(...(answer.context ?? []));
      result.errors.push(...(answer.errors ?? []).map((error) => `${label}: ${error}`));
    }
    return result;
  }
  return {
    before: (session, call, toolDefinition) => run(session, 'PreToolUse', hookTool(session, call, toolDefinition)),
    after: (session, call, toolDefinition, output, isError) =>
      run(session, isError ? 'PostToolUseFailure' : 'PostToolUse', { ...hookTool(session, call, toolDefinition), tool_response: output }),
  };
}
