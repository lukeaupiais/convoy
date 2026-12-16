import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pluginDataPath } from './plugin-mcp.mjs';
import { readPluginPackage } from './plugin-package.mjs';

/** Where this runner keeps installed plugins, one folder per name and pinned revision. */
export function pluginStoreRoot(env = process.env) {
  return resolve(env.CONVOY_PLUGIN_DIR ?? join(homedir(), '.convoy', 'plugins'));
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DIGEST = /^[0-9a-f]{64}$/;

export function revisionPath(request, store) {
  if (!NAME.test(request.name ?? '') || !DIGEST.test(request.digest ?? '')) throw new Error('Invalid plugin revision.');
  return join(store, request.name, request.digest);
}

/** A pinned revision on this runner, checked against its digest: its folder, data folder and record. */
export async function pinnedPlugin(request, store = pluginStoreRoot()) {
  const path = revisionPath(request, store);
  try { await stat(path); } catch { throw new Error('This plugin isn’t installed on this runner.'); }
  const record = await readPluginPackage(path);
  if (record.digest !== request.digest) throw new Error('The pinned plugin changed on this runner; add it again.');
  return { path, data: pluginDataPath(store, request.name), record };
}
