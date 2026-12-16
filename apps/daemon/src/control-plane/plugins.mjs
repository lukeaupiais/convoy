import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';

export const pluginCommands = ['inspectPlugin', 'installPlugin', 'removePlugin', 'setPluginEnabled', 'setPluginSandbox', 'setPluginPlace'];

/** The places in Convoy a plugin can add to; each can be turned off on its own. */
export const PLUGIN_PLACES = ['agents', 'ticket', 'run', 'code'];

/** Whether an installed plugin shows up in one place: it is on, and that place wasn't turned off. */
export const pluginOn = (plugin, place) => !!plugin?.enabled && plugin.places?.[place] !== false;
export const pluginSurfaceCommands = ['openPluginSurface', 'callPluginSurfaceTool'];

const text = (value, max) => typeof value === 'string' && value.length <= max ? value : undefined;

/** The source a person typed: a git URL or a folder on the runner, with an optional subfolder. */
export function pluginSource(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a git URL or a runner folder.');
  const subdirectory = value.subdirectory ? text(value.subdirectory, 500) : undefined;
  if (value.kind === 'git' && text(value.url, 2000)) return { kind: 'git', url: value.url.trim(), ...(text(value.ref, 200) ? { ref: value.ref } : {}), ...(subdirectory ? { subdirectory } : {}) };
  if (value.kind === 'path' && text(value.path, 2000)) return { kind: 'path', path: value.path.trim(), ...(subdirectory ? { subdirectory } : {}) };
  throw new Error('Choose a git URL or a runner folder.');
}

/** Panels a plugin adds to Convoy's own pages, from extensions.dev.convoy.surfaces (ticket, run). */
function surfaces(record) {
  const result = {};
  for (const place of ['ticket', 'run']) {
    const surface = record.convoy?.surfaces?.[place];
    if (!surface || typeof surface.tool !== 'string') continue;
    const server = typeof surface.server === 'string' ? surface.server : Object.keys(record.mcpServers)[0];
    if (!server || !Object.hasOwn(record.mcpServers, server)) continue;
    result[place] = { server, tool: surface.tool, title: text(surface.title, 80) ?? record.displayName ?? record.name };
  }
  return result;
}

/** What a plugin adds to Code, by name; the runner reads the commands to run from the pinned plugin. */
function code(record) {
  return {
    views: (record.code?.views ?? []).map(({ id, title }) => ({ id, title })),
    commands: (record.code?.commands ?? []).map(({ id, title }) => ({ id, title })),
    languageServers: Object.entries(record.lspServers ?? {}).map(([name, server]) => ({ name, extensionToLanguage: server.extensionToLanguage })),
  };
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
    surfaces: surfaces(record),
    code: code(record),
  };
}

/**
 * Installs plugin packages onto an organization's runners. The runner keeps
 * each revision immutable; the daemon keeps which revision is pinned, where,
 * and whether it is on. Plugins belong to an organization, like extensions.
 */
/** Remote servers that offer a sign-in, with the app identity the plugin ships (often a placeholder to fill in). */
async function remoteServers(servers, discover) {
  const remote = {};
  const oauth = {};
  for (const [name, server] of Object.entries(servers ?? {})) {
    if (typeof server?.url !== 'string' || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(server.url) || server.url.includes('${')) continue;
    if (!(await discover(server.url).catch(() => undefined))) continue;
    const scopes = Array.isArray(server.scopes) ? server.scopes.filter((value) => typeof value === 'string').slice(0, 50) : undefined;
    remote[name] = { url: server.url, ...(scopes?.length ? { scopes } : {}) };
    const own = server.oauth ?? {};
    const clientId = own.client_id ?? own.clientId;
    if (typeof clientId === 'string') oauth[name] = { clientId, ...(typeof (own.client_secret ?? own.clientSecret) === 'string' ? { clientSecret: own.client_secret ?? own.clientSecret } : {}) };
  }
  return { remote, oauth };
}

export function createPluginCoordinator({ state, runners, authorize, audit, save, skills, allows = () => true, discoverSignIn = async () => undefined, forgetSignIns = () => {} }) {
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
  async function detach(plugin, command, actor) {
    for (const rootId of plugin.skillRootIds ?? []) await skills.detach(rootId, command, actor);
    plugin.skillRootIds = [];
  }
  /** Skills are snapshotted from the plugin's own runner, so every session in the organization gets them; the session's runner wins when a plugin is on several. */
  function sessionSkillRoots(session) {
    const organizationId = state.projects?.find((project) => project.id === session.projectId)?.organizationId;
    const byName = new Map();
    for (const plugin of state.plugins) {
      if (!pluginOn(plugin, 'agents') || plugin.organizationId !== organizationId) continue;
      if (!byName.has(plugin.name) || plugin.runnerId === session.runnerId) byName.set(plugin.name, plugin);
    }
    return [...byName.values()].flatMap((plugin) => plugin.skillRootIds ?? []);
  }
  /** Asks each MCP server in the plugin for its tools once, at install; agents get them from this list. */
  async function listTools(runner, record) {
    if (!record.mcpServers.length) return {};
    const result = await runners.pluginStore(runner, { operation: 'tools', name: record.name, digest: record.digest }).catch((error) => ({ error: error.message }));
    if (result.servers) return result.servers;
    return Object.fromEntries(record.mcpServers.map((server) => [server, { error: result.error ?? 'The runner could not list this server’s tools.' }]));
  }
  const widgetMeta = (tool) => ({ ...(tool?._meta?.['ui/resourceUri'] ? { resourceUri: tool._meta['ui/resourceUri'] } : {}), ...(tool?._meta?.ui ?? {}) });
  /** The tool result a widget belongs to, and the pinned plugin that drew it. */
  function widgetSource(session, callId) {
    const result = session.events?.findLast((item) => item.type === 'tool_result' && item.callId === callId);
    const extension = result?.extension;
    if (extension?.adapter !== 'plugin-mcp' || !extension.widget) throw new Error('This tool result has no widget.');
    const plugin = state.plugins.find((item) => item.id === extension.pluginId && item.digest === extension.revision);
    if (!plugin?.enabled) throw new Error('This widget’s plugin was turned off or updated.');
    const runner = state.runners.find((item) => item.id === plugin.runnerId);
    if (!runner) throw new Error('The runner with this plugin is gone.');
    return { result, extension, plugin, runner };
  }
  const MAX_WIDGET = 5 * 1024 * 1024;
  /** Reads a widget's page (MCP Apps) from the plugin's server and packs what the host needs to start it. */
  async function widgetPage({ plugin, runner, server, uri, tool, args, result, isError, principal }) {
    const read = await runners.pluginStore(runner, { operation: 'resource', name: plugin.name, digest: plugin.digest, server, uri, as: { pluginId: plugin.id, principal } });
    const content = read?.contents?.find((item) => item.uri === uri) ?? read?.contents?.[0];
    if (!content || !String(content.mimeType ?? '').startsWith('text/html')) throw new Error('The plugin didn’t return a page for this widget.');
    const html = typeof content.text === 'string' ? content.text : Buffer.from(String(content.blob ?? ''), 'base64').toString('utf8');
    if (!html || html.length > MAX_WIDGET) throw new Error('This widget’s page is empty or too large.');
    const ui = content._meta?.ui ?? {};
    return {
      html,
      csp: ui.csp ?? {},
      permissions: ui.permissions ?? {},
      ...(typeof ui.prefersBorder === 'boolean' ? { prefersBorder: ui.prefersBorder } : {}),
      plugin: plugin.displayName ?? plugin.name,
      tool: { name: tool, ...(plugin.mcpTools?.[server]?.tools?.find((item) => item.name === tool) ?? {}) },
      arguments: args,
      result,
      isError,
    };
  }
  /** A widget's page and what it needs to start: the call's arguments and result. */
  async function openWidget(session, callId) {
    const { result, extension, plugin, runner } = widgetSource(session, callId);
    const requested = session.events.findLast((item) => item.type === 'tool_requested' && item.callId === callId);
    return widgetPage({ plugin, runner, server: extension.server, uri: extension.widget, tool: extension.tool, args: requested?.args ?? {}, result: result.output, isError: result.isError === true, principal: session.executionPrincipal });
  }
  /**
   * A widget calling its own server's tools. Read-only tools run; anything else
   * needs the person's confirmation from the page around the widget.
   */
  function callFromWidget({ plugin, runner, server, command, workingDirectory, principal }) {
    const tool = plugin.mcpTools?.[server]?.tools?.find((item) => item.name === command.name);
    if (!tool) throw new Error('This widget asked for a tool its plugin doesn’t have.');
    if (!(widgetMeta(tool).visibility ?? ['model', 'app']).includes('app')) throw new Error('This tool isn’t available to widgets.');
    if (tool.annotations?.readOnlyHint !== true && command.confirmed !== true) throw new Error('Confirm before the widget runs this tool.');
    if (JSON.stringify(command.arguments ?? {}).length > 40000) throw new Error('Widget tool arguments are too large.');
    return runners.pluginStore(runner, {
      operation: 'call', name: plugin.name, digest: plugin.digest, server, tool: tool.name, args: command.arguments ?? {},
      ...(workingDirectory ? { workingDirectory } : {}),
      as: { pluginId: plugin.id, principal },
    });
  }
  async function widgetCall(session, command) {
    const { extension, plugin, runner } = widgetSource(session, command.callId);
    const here = session.runnerId === runner.id && session.workspace?.path;
    return callFromWidget({ plugin, runner, server: extension.server, command, principal: session.executionPrincipal, workingDirectory: here ? posix.resolve(session.workspace.path, session.workingDirectory ?? '.') : undefined });
  }
  /**
   * Convoy-only: a plugin can put a panel on tickets and workflow runs (extensions.dev.convoy.surfaces).
   * The caller has checked access and names the place and person: { place, organizationId, args, principal }.
   * Convoy calls the plugin's tool with args and shows the tool's widget there.
   */
  function surfaceSource(command, target) {
    const plugin = state.plugins.find((item) => item.id === command.pluginId && item.organizationId === target.organizationId);
    const surface = plugin?.surfaces?.[target.place];
    if (!pluginOn(plugin, target.place) || !surface) throw new Error(`This plugin has no ${target.place} panel.`);
    const runner = state.runners.find((item) => item.id === plugin.runnerId);
    if (!runner) throw new Error('The runner with this plugin is gone.');
    return { plugin, surface, runner };
  }
  async function openSurface(command, target) {
    const { plugin, surface, runner } = surfaceSource(command, target);
    const uri = widgetMeta(plugin.mcpTools?.[surface.server]?.tools?.find((item) => item.name === surface.tool)).resourceUri;
    if (typeof uri !== 'string' || !uri.startsWith('ui://')) throw new Error(`This plugin’s ${target.place} panel has no page.`);
    const { args } = target;
    const as = { pluginId: plugin.id, principal: target.principal };
    const result = await runners.pluginStore(runner, { operation: 'call', name: plugin.name, digest: plugin.digest, server: surface.server, tool: surface.tool, args, as });
    return widgetPage({ plugin, runner, server: surface.server, uri, tool: surface.tool, args, result, isError: result?.isError === true, principal: target.principal });
  }
  async function surfaceCall(command, target) {
    const { plugin, surface, runner } = surfaceSource(command, target);
    return callFromWidget({ plugin, runner, server: surface.server, command, principal: target.principal });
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
      if (!allows(organizationId, source)) throw new Error('This workspace only adds plugins from its catalogs.');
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
        // Like a VS Code extension, a plugin runs with the runner's access unless someone sandboxes it.
        sandbox: existing?.sandbox ?? 'host',
        places: existing?.places ?? {},
        // Which tool each Code palette command calls, as surfaces keep theirs.
        codeCommands: result.record.code?.commands ?? [],
        ...summary(result.record),
        installedAt: new Date().toISOString(),
        installedBy: actor.kind === 'user' ? actor.userId : actor.kind,
      };
      const replaced = existing && existing.digest !== record.digest ? { name: existing.name, digest: existing.digest } : undefined;
      // A new revision lives in a new folder, so its skills are a new skill folder too.
      if (existing?.skillRootIds?.length) await detach(existing, command, actor);
      record.mcpTools = await listTools(runner, record);
      const signIn = await remoteServers(result.record.mcpServers, discoverSignIn);
      if (Object.keys(signIn.remote).length) {
        record.remoteServers = signIn.remote;
        record.remoteOAuth = signIn.oauth;
      }
      record.skillRootIds = record.enabled ? await skills.attach(record, result.record, command, actor) : [];
      if (existing) {
        Object.keys(existing).forEach((key) => delete existing[key]);
        Object.assign(existing, record);
      } else state.plugins.push(record);
      await save();
      await audit(command, actor, existing ? 'plugin.update' : 'plugin.install', record.id);
      if (replaced) await runners.pluginStore(runner, { operation: 'remove', ...replaced }).catch(() => {});
      const { remoteOAuth: _hidden, ...shown } = structuredClone(record);
      return shown;
    }
    const value = plugin(command.pluginId, organizationId);
    if (command.action === 'setPluginEnabled') {
      const enabled = command.enabled === true;
      if (enabled !== value.enabled) {
        if (enabled) {
          const read = await runners.pluginStore(runnerFor(value.runnerId, organizationId), { operation: 'read', name: value.name, digest: value.digest });
          if (read.status !== 'current') throw new Error('This plugin’s files changed or are missing on the runner. Add it again.');
          value.skillRootIds = await skills.attach(value, read.record, command, actor);
        } else await detach(value, command, actor);
      }
      value.enabled = enabled;
      await save();
      await audit(command, actor, value.enabled ? 'plugin.enable' : 'plugin.disable', value.id);
      return structuredClone(value);
    }
    if (command.action === 'setPluginSandbox') {
      if (!['contained', 'host'].includes(command.sandbox)) throw new Error('Choose Sandboxed or Full access.');
      value.sandbox = command.sandbox;
      await save();
      await audit(command, actor, value.sandbox === 'contained' ? 'plugin.sandbox' : 'plugin.full-access', value.id);
      return structuredClone(value);
    }
    if (command.action === 'setPluginPlace') {
      if (!PLUGIN_PLACES.includes(command.place)) throw new Error('Choose agents, ticket, run or code.');
      const places = { ...value.places };
      if (command.enabled === true) delete places[command.place];
      else places[command.place] = false;
      value.places = places;
      await save();
      await audit(command, actor, command.enabled === true ? 'plugin.place-on' : 'plugin.place-off', value.id);
      return structuredClone(value);
    }
    if (command.action === 'removePlugin') {
      await detach(value, command, actor);
      state.plugins = state.plugins.filter((item) => item !== value);
      forgetSignIns(value);
      await save();
      await audit(command, actor, 'plugin.remove', value.id);
      // The files go last and best-effort: a runner that is offline keeps an unused folder.
      const runner = state.runners.find((item) => item.id === value.runnerId);
      if (runner) await runners.pluginStore(runner, { operation: 'remove', name: value.name, digest: value.digest, purgeData: true }).catch(() => {});
      return { removed: true };
    }
    throw new Error('Unknown plugin command.');
  }
  /** After someone signs in, a server that hid its tools from anonymous callers lists them. */
  async function refreshTools(plugin, server, token) {
    const runner = state.runners.find((item) => item.id === plugin.runnerId);
    if (!runner) return;
    const result = await runners.pluginStore(runner, { operation: 'tools', name: plugin.name, digest: plugin.digest, tokens: { [server]: token } });
    if (result?.servers?.[server]?.tools) {
      plugin.mcpTools = { ...plugin.mcpTools, [server]: result.servers[server] };
      await save();
    }
  }
  return { command, sessionSkillRoots, openWidget, widgetCall, openSurface, surfaceCall, refreshTools };
}
