import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Reads a plugin catalog: a Claude Code marketplace (.claude-plugin/marketplace.json)
 * or a Codex one (.agents/plugins/marketplace.json). Each entry becomes a
 * source Convoy can install from, or says why it can't.
 */

export const CATALOG_FILES = ['.agents/plugins/marketplace.json', '.claude-plugin/marketplace.json'];
const text = (value, max = 500) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
const relative = (value) => {
  const path = String(value).replace(/^\.\//, '').replace(/\/$/, '');
  if (!path || path === '.') return '';
  if (path.startsWith('/') || path.split('/').some((part) => part === '..' || !part)) throw new Error('Catalog paths must stay inside the catalog.');
  return path;
};
const gitUrl = (value) => {
  if (typeof value !== 'string' || !/^https:\/\/[^\s@]+$/.test(value)) throw new Error('Only https:// git sources install.');
  return value;
};
const ref = (value) => (typeof value === 'string' && /^[A-Za-z0-9._/-]{1,200}$/.test(value) && !value.startsWith('-') ? { ref: value } : {});

/** Where one entry's files are, relative to the catalog's own source. */
export function entrySource(source, catalog, root = '') {
  const inCatalog = (path) => {
    const subdirectory = [catalog.subdirectory, root, relative(path)].filter(Boolean).join('/');
    return { ...catalog, ...(subdirectory ? { subdirectory } : {}) };
  };
  if (typeof source === 'string') return inCatalog(source);
  if (!source || typeof source !== 'object') throw new Error('This entry has no source.');
  switch (source.source) {
    case 'local':
      return inCatalog(source.path ?? '');
    case 'github':
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repo ?? '')) throw new Error('Invalid GitHub repository.');
      return { kind: 'git', url: `https://github.com/${source.repo}.git`, ...ref(source.ref ?? source.sha), ...(source.path ? { subdirectory: relative(source.path) } : {}) };
    case 'url':
      return { kind: 'git', url: gitUrl(source.url), ...ref(source.ref ?? source.sha) };
    case 'git-subdir':
      return { kind: 'git', url: gitUrl(source.url), ...ref(source.ref ?? source.sha), subdirectory: relative(source.path ?? '') };
    case 'npm':
      throw new Error('npm packages aren’t supported yet.');
    default:
      throw new Error(`Unknown source type ${source.source}.`);
  }
}

export function normalizeCatalog(json, catalog) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.plugins)) throw new Error('A marketplace.json needs a plugins list.');
  const root = json.metadata?.pluginRoot ? relative(json.metadata.pluginRoot) : '';
  const plugins = json.plugins.slice(0, 1000).flatMap((entry) => {
    const name = text(entry?.name, 64);
    if (!name) return [];
    const base = {
      name,
      ...(text(entry.description, 1000) ? { description: text(entry.description, 1000) } : {}),
      ...(text(entry.version, 64) ? { version: text(entry.version, 64) } : {}),
      ...(text(entry.category, 64) ? { category: text(entry.category, 64) } : {}),
      ...(text(entry.interface?.displayName ?? entry.displayName, 100) ? { displayName: text(entry.interface?.displayName ?? entry.displayName, 100) } : {}),
    };
    if (entry.policy?.installation === 'NOT_AVAILABLE') return [];
    try {
      // A plain string path resolves under metadata.pluginRoot, as in Claude Code.
      return [{ ...base, source: entrySource(entry.source, catalog, typeof entry.source === 'string' ? root : '') }];
    } catch (error) {
      return [{ ...base, unavailable: error.message }];
    }
  });
  return { name: text(json.name, 100) ?? 'catalog', ...(text(json.interface?.displayName, 100) ? { displayName: text(json.interface.displayName, 100) } : {}), plugins };
}

export async function readCatalog(folder, catalog) {
  for (const file of CATALOG_FILES) {
    let raw;
    try { raw = await readFile(join(folder, file), 'utf8'); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (raw.length > 2 * 1024 * 1024) throw new Error('This marketplace.json is too large.');
    return normalizeCatalog(JSON.parse(raw), catalog);
  }
  throw new Error('No marketplace.json found (.claude-plugin/ or .agents/plugins/).');
}
