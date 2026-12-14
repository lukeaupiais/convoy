import { randomUUID } from 'node:crypto';

export const pluginCommands = ['inspectPlugin', 'installPlugin', 'removePlugin', 'setPluginEnabled'];

const text = (value, max) => typeof value === 'string' && value.length <= max ? value : undefined;

/** The source a person typed: a git URL or a folder on the runner, with an optional subfolder. */
function pluginSource(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a git URL or a runner folder.');
  const subdirectory = value.subdirectory ? text(value.subdirectory, 500) : undefined;
  if (value.kind === 'git' && text(value.url, 2000)) return { kind: 'git', url: value.url.trim(), ...(text(value.ref, 200) ? { ref: value.ref } : {}), ...(subdirectory ? { subdirectory } : {}) };
  if (value.kind === 'path' && text(value.path, 2000)) return { kind: 'path', path: value.path.trim(), ...(subdirectory ? { subdirectory } : {}) };
  throw new Error('Choose a git URL or a runner folder.');
}

/** What the plugin page shows: the parts, not the code. */
function summary(record) {
  return {
    name: record.name,
    format: record.format,
    ...(record.version ? { version: record.version } : {}),
    ...(record.description ? { description: record.description } : {}),
    ...(record.displayName ? { displayName: record.displayName } : {}),
    skills: record.skills.map((skill) => skill.name),
    commands: record.commands.map((command) => command.name),
    agents: record.agents.map((agent) => agent.name),
    mcpServers: Object.keys(record.mcpServers),
    hooks: [...new Set(record.hooks.flatMap((file) => Object.keys(file.events ?? {})))],
    skipped: record.skipped,
    settings: Object.keys(record.userConfig ?? {}),
    hasExecutables: record.hasExecutables,
    diagnostics: record.diagnostics,
  };
}

/**
 * Installs plugin packages onto an organization's runners. The runner keeps
 * each revision immutable; the daemon keeps which revision is pinned, where,
 * and whether it is on. Plugins belong to an organization, like extensions.
 */
export function createPluginCoordinator({ state, runners, authorize, audit, save }) {
  state.plugins ??= [];
  function runnerFor(id, organizationId) {
    const runner = state.runners.find((value) => value.id === id && value.organizationId === organizationId);
    if (!runner?.enabled) throw new Error('Choose an available runner.');
    if (typeof runners?.pluginStore !== 'function') throw new Error('This runner cannot install plugins.');
    return runner;
  }
  function plugin(id, organizationId) {
    const value = state.plugins.find((item) => item.id === id && item.organizationId === organizationId);
    if (!value) throw new Error('Plugin not found.');
    return value;
  }
  async function command(command, actor) {
    const { organizationId } = await authorize(command, actor);
    if (command.action === 'inspectPlugin' || command.action === 'installPlugin') {
      const runner = runnerFor(command.runnerId, organizationId);
      const source = pluginSource(command.source);
      if (command.action === 'inspectPlugin') {
        const result = await runners.pluginStore(runner, { operation: 'inspect', source });
        return summary(result.record);
      }
      if (command.trusted !== true) throw new Error("Confirm you trust this plugin's author before adding it.");
      const result = await runners.pluginStore(runner, { operation: 'install', source });
      if (result.status === 'invalid')
        throw new Error(`This plugin has problems: ${result.record.diagnostics.filter((item) => item.level === 'error').map((item) => item.message).join(' ')}`);
      const existing = state.plugins.find((item) => item.organizationId === organizationId && item.runnerId === runner.id && item.name === result.record.name);
      const record = {
        id: existing?.id ?? randomUUID(),
        organizationId,
        runnerId: runner.id,
        source,
        digest: result.record.digest,
        path: result.path,
        enabled: existing?.enabled ?? true,
        ...summary(result.record),
        installedAt: new Date().toISOString(),
        installedBy: actor.kind === 'user' ? actor.userId : actor.kind,
      };
      const replaced = existing && existing.digest !== record.digest ? { name: existing.name, digest: existing.digest } : undefined;
      if (existing) {
        Object.keys(existing).forEach((key) => delete existing[key]);
        Object.assign(existing, record);
      } else state.plugins.push(record);
      await save();
      await audit(command, actor, existing ? 'plugin.update' : 'plugin.install', record.id);
      if (replaced) await runners.pluginStore(runner, { operation: 'remove', ...replaced }).catch(() => {});
      return structuredClone(record);
    }
    const value = plugin(command.pluginId, organizationId);
    if (command.action === 'setPluginEnabled') {
      value.enabled = command.enabled === true;
      await save();
      await audit(command, actor, value.enabled ? 'plugin.enable' : 'plugin.disable', value.id);
      return structuredClone(value);
    }
    if (command.action === 'removePlugin') {
      state.plugins = state.plugins.filter((item) => item !== value);
      await save();
      await audit(command, actor, 'plugin.remove', value.id);
      // The files go last and best-effort: a runner that is offline keeps an unused folder.
      const runner = state.runners.find((item) => item.id === value.runnerId);
      if (runner) await runners.pluginStore(runner, { operation: 'remove', name: value.name, digest: value.digest }).catch(() => {});
      return { removed: true };
    }
    throw new Error('Unknown plugin command.');
  }
  return { command };
}
