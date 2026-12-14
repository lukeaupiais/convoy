import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPluginHooks, hookTool } from '../../apps/daemon/src/control-plane/plugin-hooks.mjs';

test("Convoy's tools reach hooks under Claude Code's names, with absolute file paths", () => {
  const session = { workspace: { path: '/work' }, workingDirectory: 'app' };
  assert.deepEqual(hookTool(session, { name: 'shell', arguments: { command: 'ls' } }), { tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.deepEqual(hookTool(session, { name: 'write_file', arguments: { path: 'a.js', content: 'x' } }).tool_input, { path: 'a.js', content: 'x', file_path: '/work/app/a.js' });
  assert.equal(hookTool(session, { name: 'apply_patch', arguments: { path: 'a' } }).tool_name, 'Edit');
  assert.equal(hookTool(session, { name: 'x', arguments: {} }, { extension: { adapter: 'plugin-mcp', id: 'linear', server: 'api', tool: 'list' } }).tool_name, 'mcp__plugin_linear_api__list');
});

test('hooks run only for enabled plugins on the session runner that have that event, and the strictest answer wins', async () => {
  const requests = [];
  const answers = { a: { decision: 'ask', reasons: ['check'] }, b: { decision: 'deny', reasons: ['no'] } };
  const state = {
    runners: [{ id: 'r' }],
    plugins: [
      { id: '1', name: 'a', organizationId: 'o', runnerId: 'r', enabled: true, hooks: ['PreToolUse'] },
      { id: '2', name: 'b', organizationId: 'o', runnerId: 'r', enabled: true, hooks: ['PreToolUse'] },
      { id: '3', name: 'c', organizationId: 'o', runnerId: 'r', enabled: false, hooks: ['PreToolUse'] },
      { id: '4', name: 'd', organizationId: 'o', runnerId: 'r', enabled: true, hooks: ['PostToolUse'] },
    ],
  };
  const hooks = createPluginHooks({ state, organizationOf: () => 'o', runners: { pluginStore: async (_r, request) => { requests.push(request.name); return answers[request.name]; } } });
  const session = { id: 7, runnerId: 'r' };
  const result = await hooks.before(session, { name: 'shell', arguments: { command: 'ls' } });
  assert.deepEqual(requests, ['a', 'b']);
  assert.equal(result.decision, 'deny');
  assert.deepEqual(result.reasons, ['a: check', 'b: no']);
  assert.equal((await hooks.before({ ...session, pluginsOff: ['1', '2'] }, { name: 'shell', arguments: {} })).decision, undefined);
  assert.equal((await hooks.before({ id: 8 }, { name: 'shell', arguments: {} })).decision, undefined);
});
