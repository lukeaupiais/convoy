import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, cp } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readPluginPackage } from '../../packages/runner/src/index.mjs';
import { packPlugin } from '../../packages/runner/src/plugin-pack.mjs';

test('a Convoy plugin packs into one folder that Claude, Codex and Convoy all read the same way', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'convoy-pack-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = {
    'plugin.json': { name: 'release', version: '1.2.0', description: 'Release checks', displayName: 'Release', extensions: { 'dev.convoy': { hooks: './convoy-hooks.json', surfaces: { ticket: 'panel' } } } },
    'skills/checklist/SKILL.md': '---\nname: checklist\ndescription: Release checklist\n---\nCheck.',
    'mcp.json': { mcpServers: { api: { command: 'node', args: ['${PLUGIN_ROOT}/server.js'] } } },
    'convoy-hooks.json': { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '${PLUGIN_ROOT}/guard.sh' }] }] } },
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(base, 'src', path)), { recursive: true });
    await writeFile(join(base, 'src', path), JSON.stringify(content));
  }
  const { record, notes } = await packPlugin(join(base, 'src'), join(base, 'out'));
  assert.deepEqual(notes, []);
  const summary = (r) => [r.name, r.version, r.skills.map((s) => s.name), r.mcpServers, Object.keys(r.hooks[0]?.events ?? {})];
  const expected = ['release', '1.2.0', ['checklist'], { api: { command: 'node', args: ['${PLUGIN_ROOT}/server.js'] } }, ['PreToolUse']];
  assert.deepEqual(summary(record), expected);
  assert.deepEqual(record.convoy.surfaces, { ticket: 'panel' });
  // The same folder read the way Claude Code and Codex read it.
  for (const [format, drop] of [['claude', ['plugin.json', '.codex-plugin']], ['codex', ['plugin.json', '.claude-plugin']]]) {
    const copy = join(base, format);
    await cp(join(base, 'out'), copy, { recursive: true });
    for (const path of drop) await rm(join(copy, path), { recursive: true });
    const read = await readPluginPackage(copy);
    assert.equal(read.format, format);
    assert.deepEqual(summary(read), expected, format);
  }
  await assert.rejects(packPlugin(join(base, 'src'), join(base, 'out')), /isn't empty/);
});
