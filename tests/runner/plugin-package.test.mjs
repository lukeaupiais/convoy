import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readPluginPackage } from '../../packages/runner/src/index.mjs';

const skill = (name) => `---\nname: ${name}\ndescription: ${name} skill\n---\nDo ${name}.`;
async function plugin(t, files, name = 'acme-deploy') {
  const base = await mkdtemp(join(tmpdir(), 'convoy-plugin-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, name);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

test('reads a Claude Code plugin with every component it supports and names what it skips', async (t) => {
  const root = await plugin(t, {
    '.claude-plugin/plugin.json': { name: 'acme-deploy', version: '1.2.0', description: 'Deploys', agents: ['./agents/reviewer.md'], mcpServers: { api: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.js'] } }, userConfig: { token: { type: 'string', title: 'Token', description: 'API token', sensitive: true } }, lspServers: './.lsp.json' },
    'skills/deploy/SKILL.md': skill('deploy'),
    'skills/deploy/scripts/run.sh': 'echo hi',
    'commands/status.md': 'Show status',
    'commands/ops/rollback.md': 'Roll back',
    'agents/reviewer.md': 'Review',
    'hooks/hooks.json': { hooks: { PostToolUse: [{ matcher: 'Write|Edit', hooks: [{ type: 'command', command: '"${CLAUDE_PLUGIN_ROOT}"/fmt.sh' }] }] } },
    '.mcp.json': { mcpServers: { docs: { url: 'https://docs.example.com/mcp' } } },
    '.lsp.json': {},
    'themes/dark.json': {},
    'bin/acme': '#!/bin/sh',
    'server.js': '',
  });
  const record = await readPluginPackage(root);
  assert.equal(record.format, 'claude');
  assert.equal(record.name, 'acme-deploy');
  assert.equal(record.version, '1.2.0');
  assert.deepEqual(record.skills, [{ name: 'deploy', path: 'skills/deploy' }]);
  assert.deepEqual(record.commands.map((c) => c.name).sort(), ['ops:rollback', 'status']);
  assert.deepEqual(record.agents, [{ name: 'reviewer', path: 'agents/reviewer.md' }]);
  assert.deepEqual(Object.keys(record.mcpServers).sort(), ['api', 'docs']);
  assert.deepEqual(record.mcpServers.api.args, ['${PLUGIN_ROOT}/server.js']);
  assert.equal(record.hooks[0].events.PostToolUse[0].hooks[0].command, '"${PLUGIN_ROOT}"/fmt.sh');
  assert.equal(record.userConfig.token.sensitive, true);
  assert.deepEqual(record.skipped, ['Themes']);
  assert.deepEqual(record.lspServers, {});
  assert.equal(record.hasExecutables, true);
  assert.deepEqual(record.diagnostics, []);
  assert.match(record.digest, /^[0-9a-f]{64}$/);
});

test('reads a portable Agent Plugins package with OpenAI and Convoy extensions', async (t) => {
  const root = await plugin(t, {
    'plugin.json': { $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'acme-deploy', version: '2.0.0', extensions: { 'com.openai': { hooks: './hooks/hooks.json' }, 'dev.convoy': { surfaces: './dev.convoy/surfaces.json', secrets: ['ACME_TOKEN'] } } },
    '.claude-plugin/plugin.json': { name: 'ignored-because-root-wins' },
    'skills/release/SKILL.md': skill('release'),
    'skills/notes.md': 'not a skill',
    'skills/deep/nested/SKILL.md': skill('nested'),
    'mcp.json': { $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json', mcpServers: { acme: { type: 'streamable-http', url: 'https://acme.dev/mcp' } } },
    'hooks/hooks.json': { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo start' }] }] } },
    'dev.convoy/surfaces.json': [],
  });
  const record = await readPluginPackage(root);
  assert.equal(record.format, 'portable');
  assert.equal(record.name, 'acme-deploy');
  assert.deepEqual(record.skills.map((s) => s.name), ['release']);
  assert.deepEqual(Object.keys(record.mcpServers), ['acme']);
  assert.deepEqual(Object.keys(record.hooks[0].events), ['SessionStart']);
  assert.deepEqual(record.convoy.secrets, ['ACME_TOKEN']);
  assert.deepEqual(record.skipped, []);
});

test('reads a Codex fallback manifest and a manifest-less Claude plugin', async (t) => {
  const codex = await readPluginPackage(await plugin(t, { '.codex-plugin/plugin.json': { name: 'codex-tool' }, 'skills/a/SKILL.md': skill('a'), '.mcp.json': { mcpServers: { s: { command: 'srv' } } } }));
  assert.equal(codex.format, 'codex');
  assert.deepEqual(Object.keys(codex.mcpServers), ['s']);
  const bare = await readPluginPackage(await plugin(t, { 'SKILL.md': skill('solo') }, 'solo-skill'));
  assert.equal(bare.format, 'claude');
  assert.equal(bare.name, 'solo-skill');
  assert.deepEqual(bare.skills, [{ name: 'solo-skill', path: '.' }]);
});

test('reports bad paths, bad names and broken JSON instead of loading them', async (t) => {
  const record = await readPluginPackage(await plugin(t, {
    '.claude-plugin/plugin.json': { name: 'Bad Name', hooks: '../outside.json', mcpServers: './missing.json', surprise: true },
    '.mcp.json': '{ not json',
  }));
  const messages = record.diagnostics.map((d) => `${d.level}: ${d.message}`).join('\n');
  assert.match(messages, /error: Plugin name must be/);
  assert.match(messages, /error: hooks: \.\.\/outside\.json escapes/);
  assert.match(messages, /error: mcpServers: \.\/missing\.json not found/);
  assert.match(messages, /error: \.mcp\.json is not valid JSON/);
  assert.match(messages, /warning: Ignored manifest fields: surprise/);
});

test('refuses symlinks and folders that are not plugins', async (t) => {
  const root = await plugin(t, { 'skills/a/SKILL.md': skill('a') });
  await symlink('/etc/passwd', join(root, 'skills/a/leak'));
  await assert.rejects(readPluginPackage(root), /can't contain symlinks/);
  await assert.rejects(readPluginPackage(await plugin(t, { 'README.md': 'hi' })), /No plugin manifest/);
});

test('reads what a plugin adds to Code: language servers, views and palette commands', async (t) => {
  const record = await readPluginPackage(await plugin(t, {
    '.claude-plugin/plugin.json': {
      name: 'deepthought',
      mcpServers: { graph: { command: 'deepthought-mcp' } },
      extensions: {
        'dev.convoy': {
          code: {
            views: [
              { id: 'system', title: 'System', command: ['deepthought-graph', 'view', '--port', '${port}', '--root', '${CLAUDE_PLUGIN_ROOT}'], path: '/embedded/index.html' },
              { id: 'no-port', title: 'Broken', command: ['serve'] },
            ],
            commands: [
              { id: 'callers', title: 'Show callers', tool: 'callers', arguments: { symbol: '${symbol}' } },
              { id: 'elsewhere', title: 'Elsewhere', tool: 'x', server: 'missing' },
            ],
          },
        },
      },
    },
    '.lsp.json': {
      graph: { command: '${CLAUDE_PLUGIN_ROOT}/bin/lsp', args: ['--stdio'], extensionToLanguage: { '.py': 'python', bad: 'x' } },
      socket: { command: 'x', transport: 'socket', extensionToLanguage: { '.go': 'go' } },
      empty: { command: 'y' },
    },
  }, 'deepthought'));
  assert.deepEqual(record.lspServers, { graph: { command: '${PLUGIN_ROOT}/bin/lsp', args: ['--stdio'], extensionToLanguage: { '.py': 'python' } } });
  assert.deepEqual(record.code.views, [{ id: 'system', title: 'System', command: ['deepthought-graph', 'view', '--port', '${port}', '--root', '${PLUGIN_ROOT}'], path: '/embedded/index.html' }]);
  assert.deepEqual(record.code.commands, [{ id: 'callers', title: 'Show callers', server: 'graph', tool: 'callers', arguments: { symbol: '${symbol}' } }]);
  const messages = record.diagnostics.map((d) => `${d.level}: ${d.message}`).join('\n');
  assert.match(messages, /warning: .*"socket" uses socket/);
  assert.match(messages, /error: .*"empty" needs a command and extensionToLanguage/);
  assert.match(messages, /error: .*each view needs an id, a title and a command that takes \$\{port\}/);
  assert.match(messages, /error: Code command "elsewhere" names an MCP server/);
  assert.deepEqual(record.skipped, []);
});
