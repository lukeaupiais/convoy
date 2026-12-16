import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/**
 * Reads a plugin package from disk and normalizes it into one record.
 *
 * Accepts the three formats in use: a root `plugin.json` (Agent Plugins 1.0,
 * also used by ChatGPT and Codex), `.claude-plugin/plugin.json` (Claude Code)
 * and `.codex-plugin/plugin.json` (Codex fallback). Components are listed, not
 * run: installing, skills, MCP servers and hooks are later steps that consume
 * this record.
 */

const MAX_FILES = 2000, MAX_BYTES = 20 * 1024 * 1024, MAX_JSON = 1024 * 1024;
const CONVOY = 'dev.convoy';
const IGNORED = new Set(['.git', 'node_modules']);
// Components we read but do not run yet. Kept in the record so the UI can say so.
const CLAUDE_ONLY = { outputStyles: 'Output styles', themes: 'Themes', monitors: 'Monitors', channels: 'Channels', workflows: 'Claude workflows' };
const DEFAULT_LOCATIONS = { outputStyles: 'output-styles', themes: 'themes', monitors: 'monitors/monitors.json', workflows: 'workflows' };
// Every format's path tokens become the portable ones.
const TOKENS = [[/\$\{CLAUDE_PLUGIN_ROOT\}/g, '${PLUGIN_ROOT}'], [/\$\{CLAUDE_PLUGIN_DATA\}/g, '${PLUGIN_DATA}']];

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

function portableTokens(value) {
  if (typeof value === 'string') return TOKENS.reduce((text, [pattern, token]) => text.replace(pattern, token), value);
  if (Array.isArray(value)) return value.map(portableTokens);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, portableTokens(item)]));
  return value;
}

/** Lists every regular file under the root, refusing symlinks and oversized packages. */
async function walk(root) {
  const files = new Map();
  let total = 0;
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (IGNORED.has(entry.name)) continue;
      const path = join(directory, entry.name);
      const name = relative(root, path).split(sep).join('/');
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw new Error(`Plugins can't contain symlinks: ${name}`);
      if (info.isDirectory()) await visit(path);
      else if (info.isFile()) {
        total += info.size;
        if (files.size >= MAX_FILES || total > MAX_BYTES) throw new Error('Plugin is too large (2,000 files or 20 MB at most).');
        files.set(name, info.size);
      }
    }
  }
  await visit(root);
  return files;
}

/** A component path from a manifest: relative, inside the plugin, no `..`. */
function componentPath(value, label, diagnostics) {
  if (typeof value !== 'string' || !value) return diagnostics.push({ level: 'error', message: `${label}: path must be a string.` }), undefined;
  const clean = value === '.' ? '' : value.replace(/^\.\//, '').replace(/\/$/, '');
  if (value.startsWith('/') || clean.split('/').includes('..') || value.includes('\\'))
    return diagnostics.push({ level: 'error', message: `${label}: ${value} escapes the plugin folder.` }), undefined;
  return clean;
}

export async function readPluginPackage(directory) {
  const root = await realpath(directory);
  const files = await walk(root);
  const diagnostics = [];
  const has = (path) => files.has(path);
  const under = (folder) => [...files.keys()].filter((path) => (folder ? path.startsWith(folder + '/') : true));
  async function json(path) {
    if ((files.get(path) ?? 0) > MAX_JSON) throw new Error(`${path} is larger than 1 MB.`);
    try { return JSON.parse(await readFile(join(root, path), 'utf8')); }
    catch (error) { diagnostics.push({ level: 'error', message: `${path} is not valid JSON: ${error.message}` }); return undefined; }
  }

  const manifestPath = ['plugin.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json'].find(has);
  const format = { 'plugin.json': 'portable', '.codex-plugin/plugin.json': 'codex' }[manifestPath] ?? 'claude';
  // Claude Code allows a plugin with no manifest, named after its folder, if it has components.
  if (!manifestPath && !['SKILL.md', '.mcp.json', 'hooks/hooks.json'].some(has) && !['skills', 'commands', 'agents'].some((folder) => under(folder).length))
    throw new Error('No plugin manifest or plugin components found.');
  const manifest = manifestPath ? await json(manifestPath) : {};
  if (!isObject(manifest)) throw new Error(diagnostics[0]?.message ?? `${manifestPath} must be a JSON object.`);

  const name = manifest.name ?? root.split(sep).at(-1);
  if (typeof name !== 'string' || !name || name.length > 64 || /[\s@:/\\\x00-\x1f]/.test(name))
    diagnostics.push({ level: 'error', message: 'Plugin name must be 1-64 characters with no spaces, @, : or slashes.' });
  else if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(name))
    diagnostics.push({ level: 'warning', message: `Plugin name "${name}" isn't lowercase kebab-case.` });
  if (format === 'portable' && manifest.$schema && !String(manifest.$schema).startsWith('https://agent-plugins.org/'))
    diagnostics.push({ level: 'warning', message: 'plugin.json $schema is not an Agent Plugins schema.' });

  const extensions = isObject(manifest.extensions) ? manifest.extensions : {};
  const convoy = isObject(extensions[CONVOY]) ? extensions[CONVOY] : {};
  const openai = isObject(extensions['com.openai']) ? extensions['com.openai'] : {};

  // Skills: every <dir>/SKILL.md one level under each skill folder, or a SKILL.md at a listed folder.
  const skillFolders = new Set(['skills']);
  if (format === 'claude') for (const path of list(manifest.skills)) { const clean = componentPath(path, 'skills', diagnostics); if (clean !== undefined) skillFolders.add(clean); }
  if (format === 'claude' && !manifest.skills && !under('skills').length && has('SKILL.md')) skillFolders.add('');
  const skills = new Map();
  for (const folder of skillFolders) {
    const prefix = folder ? folder + '/' : '';
    if (has(prefix + 'SKILL.md') && folder !== 'skills') skills.set(folder || '.', { name: folder.split('/').at(-1) || name, path: folder || '.' });
    if (folder) for (const path of under(folder)) {
      const parts = path.slice(prefix.length).split('/');
      if (parts.length === 2 && parts[1] === 'SKILL.md') skills.set(prefix + parts[0], { name: parts[0], path: prefix + parts[0] });
    }
  }

  // Claude commands and agents: Markdown files, from the default folder or the manifest.
  async function markdown(key, folder) {
    if (format !== 'claude') return [];
    const declared = isObject(manifest[key]) ? Object.entries(manifest[key]) : null;
    if (declared) return declared.map(([id, entry]) => ({ name: id, ...(entry.source ? { path: componentPath(entry.source, key, diagnostics) } : { content: true }) }));
    const sources = manifest[key] ? list(manifest[key]).map((path) => componentPath(path, key, diagnostics)).filter((path) => path !== undefined) : [folder];
    return sources.flatMap((source) => (has(source) ? [source] : under(source)).filter((path) => path.endsWith('.md')).map((path) => ({ name: path.slice(source.length).replace(/^\//, '').replace(/\.md$/, '').replaceAll('/', ':') || path.split('/').at(-1).replace(/\.md$/, ''), path })));
  }
  const commands = await markdown('commands', 'commands');
  const agents = await markdown('agents', 'agents');

  // MCP servers: the format's default file first, then the manifest, later names replace earlier ones.
  const mcpServers = {};
  async function addServers(value, label) {
    if (typeof value === 'string') {
      if (/\.(mcpb|dxt)$/.test(value)) return diagnostics.push({ level: 'warning', message: `${label}: MCP bundles (${value}) aren't supported yet.` });
      const path = componentPath(value, label, diagnostics);
      if (path === undefined) return;
      if (!has(path)) return diagnostics.push({ level: 'error', message: `${label}: ${value} not found.` });
      const file = await json(path);
      return addServers(isObject(file?.mcpServers) ? file.mcpServers : file, path);
    }
    if (Array.isArray(value)) { for (const item of value) await addServers(item, label); return; }
    if (!isObject(value)) return;
    for (const [id, server] of Object.entries(value)) {
      if (id === '$schema') continue;
      if (!isObject(server) || (!server.command && !server.url)) { diagnostics.push({ level: 'error', message: `${label}: MCP server "${id}" needs a command or a url.` }); continue; }
      mcpServers[id] = portableTokens(server);
    }
  }
  for (const file of format === 'portable' ? ['mcp.json'] : ['.mcp.json', 'mcp.json']) if (has(file)) await addServers(file, file);
  if (format !== 'portable' && manifest.mcpServers) await addServers(manifest.mcpServers, 'mcpServers');
  if (openai.apps) await addServers(openai.apps, 'extensions.com.openai.apps');

  // Hooks: hooks/hooks.json by default, plus what the manifest or its extension names.
  const hooks = [];
  let mods = false;
  const hookSources = [convoy.hooks, format === 'portable' ? openai.hooks : manifest.hooks];
  if (has('hooks/hooks.json') && format !== 'portable') hookSources.unshift('./hooks/hooks.json');
  for (const source of hookSources.flatMap(list)) {
    if (typeof source === 'string') {
      const path = componentPath(source, 'hooks', diagnostics);
      if (path === undefined || hooks.some((hook) => hook.path === path)) continue;
      if (!has(path)) { diagnostics.push({ level: 'error', message: `hooks: ${source} not found.` }); continue; }
      const file = await json(path);
      // A hooks file holding `modules` is a Claude desktop mod (interface code), not hooks.
      if (file && Array.isArray(file.modules) && !file.hooks) mods = true;
      else if (file && !isObject(file.hooks)) diagnostics.push({ level: 'error', message: `${path} needs a top-level "hooks" object.` });
      else if (file) hooks.push({ path, events: portableTokens(file.hooks) });
    } else if (isObject(source)) hooks.push({ path: null, events: portableTokens(source) });
  }

  // Language servers, in Claude Code's format: name -> { command, args, extensionToLanguage, ... }.
  const lspServers = {};
  async function addLanguageServers(value, label) {
    if (typeof value === 'string') {
      const path = componentPath(value, label, diagnostics);
      if (path === undefined) return;
      if (!has(path)) return diagnostics.push({ level: 'error', message: `${label}: ${value} not found.` });
      return addLanguageServers(await json(path), path);
    }
    if (!isObject(value)) return;
    for (const [id, server] of Object.entries(value)) {
      if (id === '$schema') continue;
      const extensions = isObject(server?.extensionToLanguage) ? Object.entries(server.extensionToLanguage).filter(([key, language]) => /^\.[\w.+-]+$/.test(key) && typeof language === 'string') : [];
      if (!isObject(server) || typeof server.command !== 'string' || !extensions.length) { diagnostics.push({ level: 'error', message: `${label}: language server "${id}" needs a command and extensionToLanguage.` }); continue; }
      if (server.transport && server.transport !== 'stdio') { diagnostics.push({ level: 'warning', message: `${label}: language server "${id}" uses ${server.transport}; only stdio is supported.` }); continue; }
      lspServers[id] = portableTokens({
        command: server.command,
        args: Array.isArray(server.args) ? server.args.filter((arg) => typeof arg === 'string') : [],
        extensionToLanguage: Object.fromEntries(extensions),
        ...(isObject(server.env) ? { env: server.env } : {}),
        ...(server.initializationOptions !== undefined ? { initializationOptions: server.initializationOptions } : {}),
        ...(server.settings !== undefined ? { settings: server.settings } : {}),
      });
    }
  }
  if (format !== 'portable' && has('.lsp.json') && manifest.lspServers === undefined) await addLanguageServers('.lsp.json', '.lsp.json');
  if (format !== 'portable' && manifest.lspServers !== undefined) await addLanguageServers(manifest.lspServers, 'lspServers');
  if (convoy.lspServers !== undefined) await addLanguageServers(convoy.lspServers, 'extensions.dev.convoy.lspServers');

  // Convoy-only: what the plugin adds to Code (views it serves, palette commands calling its tools).
  const code = { views: [], commands: [] };
  const id = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(value);
  const title = (value) => typeof value === 'string' && value.trim() && value.length <= 60;
  for (const view of list(convoy.code?.views)) {
    const command = Array.isArray(view?.command) ? view.command : [];
    if (!id(view?.id) || !title(view.title) || !command.length || !command.every((part) => typeof part === 'string') || !command.some((part) => part.includes('${port}'))) {
      diagnostics.push({ level: 'error', message: 'extensions.dev.convoy.code.views: each view needs an id, a title and a command that takes ${port}.' });
      continue;
    }
    const path = typeof view.path === 'string' && view.path.startsWith('/') && view.path.length <= 500 ? view.path : '/';
    code.views.push(portableTokens({ id: view.id, title: view.title.trim(), command, path, ...(isObject(view.env) ? { env: view.env } : {}) }));
  }
  for (const entry of list(convoy.code?.commands)) {
    if (!id(entry?.id) || !title(entry.title) || typeof entry.tool !== 'string') {
      diagnostics.push({ level: 'error', message: 'extensions.dev.convoy.code.commands: each command needs an id, a title and a tool.' });
      continue;
    }
    const server = typeof entry.server === 'string' ? entry.server : Object.keys(mcpServers)[0];
    if (!server || !Object.hasOwn(mcpServers, server)) { diagnostics.push({ level: 'error', message: `Code command "${entry.id}" names an MCP server the plugin doesn't have.` }); continue; }
    code.commands.push({ id: entry.id, title: entry.title.trim(), server, tool: entry.tool, arguments: isObject(entry.arguments) ? entry.arguments : {} });
  }

  // Claude-only parts and install settings are kept so the plugin page can say what's skipped.
  const skipped = format === 'claude'
    ? Object.entries(CLAUDE_ONLY).filter(([key]) => manifest[key] !== undefined || manifest.experimental?.[key] !== undefined || (DEFAULT_LOCATIONS[key] && (has(DEFAULT_LOCATIONS[key]) || under(DEFAULT_LOCATIONS[key]).length))).map(([, label]) => label)
    : [];
  if (mods) skipped.push('Claude app mods');
  const unknown = Object.keys(manifest).filter((key) => !KNOWN.has(key));
  if (unknown.length) diagnostics.push({ level: 'warning', message: `Ignored manifest fields: ${unknown.join(', ')}.` });

  const hash = createHash('sha256');
  for (const path of [...files.keys()].sort()) { const bytes = await readFile(join(root, path)); hash.update(`${path.length}:${path}${bytes.length}:`); hash.update(bytes); }

  return {
    name,
    format,
    version: typeof manifest.version === 'string' ? manifest.version : undefined,
    description: typeof manifest.description === 'string' ? manifest.description : undefined,
    displayName: manifest.displayName ?? manifest.interface?.displayName ?? openai.interface?.displayName,
    skills: [...skills.values()].sort((a, b) => a.name.localeCompare(b.name)),
    commands,
    agents,
    mcpServers,
    hooks,
    lspServers,
    code,
    userConfig: isObject(manifest.userConfig) ? manifest.userConfig : undefined,
    convoy,
    skipped,
    hasExecutables: under('bin').length > 0,
    diagnostics,
    digest: hash.digest('hex'),
  };
}

const KNOWN = new Set(['$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'metadata', 'icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl', 'defaultEnabled', 'engines', 'dependencies', 'network', 'userConfig', 'types', 'channels', 'skills', 'commands', 'agents', 'hooks', 'mcpServers', 'lspServers', 'outputStyles', 'workflows', 'experimental', 'themes', 'monitors', 'extensions', 'interface', 'apps']);
