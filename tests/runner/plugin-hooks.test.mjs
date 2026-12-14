import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pluginStore } from '../../packages/runner/src/index.mjs';
import { matches } from '../../packages/runner/src/plugin-hooks.mjs';

const hooks = {
  hooks: {
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/guard.cjs"' }] },
      { matcher: 'Write|Edit', hooks: [{ type: 'command', command: `echo '{"hookSpecificOutput":{"permissionDecision":"ask","permissionDecisionReason":"Check edits"}}'` }] },
      { hooks: [{ type: 'prompt', prompt: 'x' }] },
    ],
    PostToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: `echo '{"hookSpecificOutput":{"additionalContext":"Run the linter next."}}'` }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo "Today is release day."; exit 0' }, { type: 'command', command: 'exit 1' }] }],
  },
};
// Blocks rm -rf; reads the tool input from stdin like a Claude Code hook.
const guard = `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const i=JSON.parse(s);if(/rm -rf/.test(i.tool_input.command)){console.error('No rm -rf in '+i.cwd.split('/').pop());process.exit(2)}})`;

async function install(t) {
  const base = await mkdtemp(join(tmpdir(), 'convoy-plugin-hooks-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = { '.claude-plugin/plugin.json': { name: 'guard' }, 'hooks/hooks.json': hooks, 'guard.cjs': guard };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(base, 'source', path)), { recursive: true });
    await writeFile(join(base, 'source', path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  await mkdir(join(base, 'work'));
  const store = join(base, 'store');
  const { record } = await pluginStore({ operation: 'install', source: { kind: 'path', path: join(base, 'source') } }, undefined, store);
  const hook = (event, input) => pluginStore({ operation: 'hook', name: 'guard', digest: record.digest, event, input, workingDirectory: join(base, 'work') }, undefined, store);
  return { hook };
}

test('a PreToolUse hook blocks, asks or stays silent, by matcher', async (t) => {
  const { hook } = await install(t);
  const blocked = await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'rm -rf /' } });
  assert.equal(blocked.decision, 'deny');
  assert.deepEqual(blocked.reasons, ['No rm -rf in work']);
  assert.match(blocked.errors[0], /prompt hooks aren't supported/);
  assert.equal((await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } })).decision, undefined);
  const edit = await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: 'a' } });
  assert.deepEqual([edit.decision, edit.reasons], ['ask', ['Check edits']]);
  assert.deepEqual((await hook('PostToolUse', { tool_name: 'Read', tool_input: {} })).context, ['Run the linter next.']);
  const prompt = await hook('UserPromptSubmit', { prompt: 'hi' });
  assert.deepEqual([prompt.context, prompt.errors.length, prompt.ran], [['Today is release day.'], 1, 2]);
});

test('matchers are anchored regular expressions over the tool name', () => {
  assert.equal(matches('Bash', 'Bash'), true);
  assert.equal(matches('Bash', 'BashOutput'), false);
  assert.equal(matches('mcp__.*', 'mcp__linear__list'), true);
  assert.equal(matches(undefined, 'Read'), true);
  assert.equal(matches('(', 'Read'), false);
});
