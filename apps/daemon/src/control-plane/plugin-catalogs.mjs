import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pluginSource } from './plugins.mjs';

export const pluginCatalogCommands = ['addPluginCatalog', 'refreshPluginCatalog', 'removePluginCatalog', 'setPluginPolicy'];

/**
 * Catalogs an organization browses for plugins: Claude Code or Codex
 * marketplaces in a git repository or runner folder. With the policy on,
 * plugins can only be added from an entry in one of them.
 */
export function createPluginCatalogs({ state, runners, authorize, audit, save }) {
  state.pluginCatalogs ??= [];
  state.pluginPolicies ??= {};
  function runnerFor(id, organizationId) {
    const runner = state.runners.find((value) => value.id === id && value.organizationId === organizationId);
    if (!runner?.enabled) throw new Error('Choose an available runner.');
    return runner;
  }
  async function read(runner, source) {
    const result = await runners.pluginStore(runner, { operation: 'catalog', source });
    return result.catalog;
  }
  /** Whether an organization may add a plugin from this source. */
  function allows(organizationId, source) {
    if (!state.pluginPolicies[organizationId]?.onlyCatalogs) return true;
    return state.pluginCatalogs.some((catalog) => catalog.organizationId === organizationId &&
      catalog.plugins.some((entry) => entry.source && isDeepStrictEqual(entry.source, source)));
  }
  async function command(command, actor) {
    const { organizationId } = await authorize(command, actor);
    if (command.action === 'setPluginPolicy') {
      state.pluginPolicies[organizationId] = { onlyCatalogs: command.onlyCatalogs === true };
      await save();
      await audit(command, actor, 'plugin.policy', organizationId);
      return structuredClone(state.pluginPolicies[organizationId]);
    }
    if (command.action === 'addPluginCatalog') {
      const source = pluginSource(command.source);
      const runner = runnerFor(command.runnerId, organizationId);
      const read_ = await read(runner, source);
      if (state.pluginCatalogs.some((item) => item.organizationId === organizationId && isDeepStrictEqual(item.source, source)))
        throw new Error('This catalog is already added.');
      const catalog = { id: randomUUID(), organizationId, runnerId: runner.id, source, ...read_, refreshedAt: new Date().toISOString() };
      state.pluginCatalogs.push(catalog);
      await save();
      await audit(command, actor, 'plugin.catalog.add', catalog.id);
      return structuredClone(catalog);
    }
    const catalog = state.pluginCatalogs.find((item) => item.id === command.catalogId && item.organizationId === organizationId);
    if (!catalog) throw new Error('Catalog not found.');
    if (command.action === 'refreshPluginCatalog') {
      Object.assign(catalog, await read(runnerFor(catalog.runnerId, organizationId), catalog.source), { refreshedAt: new Date().toISOString() });
      await save();
      return structuredClone(catalog);
    }
    if (command.action === 'removePluginCatalog') {
      state.pluginCatalogs = state.pluginCatalogs.filter((item) => item !== catalog);
      await save();
      await audit(command, actor, 'plugin.catalog.remove', catalog.id);
      return { removed: true };
    }
    throw new Error('Unknown plugin catalog command.');
  }
  return { command, allows };
}
