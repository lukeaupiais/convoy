import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readPluginPackage } from './plugin-package.mjs';

/**
 * Writes a plugin that installs in Claude Code, Codex and Convoy alike:
 * .claude-plugin/plugin.json, .codex-plugin/plugin.json and a portable
 * plugin.json that keeps Convoy-only parts under extensions["dev.convoy"].
 * Skills, MCP servers and hooks go to the places all three read.
 */

const SKIP = new Set(['.git', 'node_modules']);
const META = ['name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords'];
const MANIFESTS = ['plugin.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json'];
const claudeTokens = (value) => JSON.parse(JSON.stringify(value).replaceAll('${PLUGIN_ROOT}', '${CLAUDE_PLUGIN_ROOT}').replaceAll('${PLUGIN_DATA}', '${CLAUDE_PLUGIN_DATA}'));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export async function packPlugin(source, out) {
  const record = await readPluginPackage(source);
  const errors = record.diagnostics.filter((item) => item.level === 'error');
  if (errors.length) throw new Error(`Fix these first: ${errors.map((item) => item.message).join(' ')}`);
  if ((await readdir(out).catch(() => [])).length) throw new Error(`${out} isn't empty.`);
  const manifestPath = MANIFESTS.find((path) => record.format === { 'plugin.json': 'portable', '.claude-plugin/plugin.json': 'claude', '.codex-plugin/plugin.json': 'codex' }[path]);
  const manifest = await readFile(join(source, manifestPath), 'utf8').then(JSON.parse).catch(() => ({}));
  const notes = [];
  const outside = record.skills.filter((skill) => !skill.path.startsWith('skills/'));
  if (outside.length) notes.push(`Move these skills under skills/ so Codex and Convoy find them: ${outside.map((skill) => skill.path).join(', ')}.`);

  await mkdir(out, { recursive: true });
  await cp(source, out, { recursive: true, verbatimSymlinks: true, filter: (path) => !SKIP.has(path.split('/').at(-1)) });
  for (const path of MANIFESTS) await rm(join(out, path), { force: true });

  const meta = Object.fromEntries(META.filter((key) => manifest[key] !== undefined).map((key) => [key, manifest[key]]));
  meta.name = record.name;
  const servers = claudeTokens(record.mcpServers);
  const hasServers = Object.keys(servers).length > 0;
  if (hasServers) {
    await writeFile(join(out, '.mcp.json'), json({ mcpServers: servers }));
    await writeFile(join(out, 'mcp.json'), json({ mcpServers: servers }));
  }
  // Hooks from every source, in one file at the default place.
  const events = {};
  for (const file of record.hooks) for (const [event, groups] of Object.entries(file.events)) (events[event] ??= []).push(...claudeTokens(groups));
  const hasHooks = Object.keys(events).length > 0;
  if (hasHooks) {
    await mkdir(join(out, 'hooks'), { recursive: true });
    await writeFile(join(out, 'hooks/hooks.json'), json({ hooks: events }));
  }
  const displayName = record.displayName;
  // Claude keeps its own component fields (commands, agents, ...); servers and hooks are now at their defaults.
  const claude = record.format === 'claude'
    ? Object.fromEntries(Object.entries(manifest).filter(([key]) => !['mcpServers', 'hooks', 'skills'].includes(key)))
    : { ...meta };
  await mkdir(join(out, '.claude-plugin'), { recursive: true });
  await writeFile(join(out, '.claude-plugin/plugin.json'), json({ ...claude, name: record.name }));
  await mkdir(join(out, '.codex-plugin'), { recursive: true });
  await writeFile(join(out, '.codex-plugin/plugin.json'), json({
    ...meta,
    ...(record.skills.length ? { skills: './skills/' } : {}),
    ...(hasServers ? { mcpServers: './.mcp.json' } : {}),
    ...(hasHooks ? { hooks: './hooks/hooks.json' } : {}),
    ...(displayName || meta.description ? { interface: { ...(displayName ? { displayName } : {}), ...(meta.description ? { shortDescription: meta.description } : {}) } } : {}),
  }));
  const extensions = isObject(manifest.extensions) ? manifest.extensions : {};
  await writeFile(join(out, 'plugin.json'), json({
    ...meta,
    ...(displayName ? { displayName } : {}),
    extensions: {
      ...extensions,
      'dev.convoy': { ...(extensions['dev.convoy'] ?? record.convoy ?? {}), ...(hasHooks ? { hooks: './hooks/hooks.json' } : {}) },
    },
  }));
  const packed = await readPluginPackage(out);
  return { record: packed, notes };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
