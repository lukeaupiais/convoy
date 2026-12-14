import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { pluginStore } from '../../packages/runner/src/index.mjs';

const message = (content, stopReason) => ({ role: 'assistant', content, stopReason, timestamp: Date.now() });
const call = (id, name, args) => message([{ type: 'toolCall', id, name, arguments: args }], 'toolUse');
const until = async (read) => {
  for (let attempt = 0; attempt < 400; attempt++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out');
};

// Blocks reading .env files and reminds the agent after every read.
const guard = `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const i=JSON.parse(s);if(i.hook_event_name==='PreToolUse'&&/\\.env$/.test(i.tool_input.file_path)){console.error('Secrets stay out of chats.');process.exit(2)}if(i.hook_event_name==='PostToolUse')console.log(JSON.stringify({hookSpecificOutput:{additionalContext:'Summarise, do not paste.'}}))})`;

test("a plugin's hooks block a tool call and add context after another", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-plugin-hooks-'));
  const source = join(directory, 'plugin');
  const files = {
    '.claude-plugin/plugin.json': JSON.stringify({ name: 'guard' }),
    'hooks/hooks.json': JSON.stringify({ hooks: {
      PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/guard.cjs"' }] }],
      PostToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/guard.cjs"' }] }],
    } }),
    'guard.cjs': guard,
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), content);
  }
  const work = join(directory, 'work');
  await mkdir(work);
  const store = join(directory, 'store');
  const prompts = [];
  let turn = 0;
  const runtime = await createRuntime({
    directory: join(directory, 'state'),
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: {
      pluginStore: async (_runner, request, signal) => pluginStore(request, signal, store),
      execute: async (_runner, request) => {
        if (request.action === 'probe') return { repository: work, tools: ['read_file'], shell: false };
        if (request.action === 'provision') return { path: work, branch: 'main' };
        if (request.action === 'diff') return { digest: 'same' };
        return { text: 'hello', sha256: 'x' };
      },
    },
    generate: async function* (input) {
      turn++;
      prompts.push(input);
      yield { type: 'result', message: turn === 1 ? call('env', 'read_file', { path: '.env' }) : turn === 2 ? call('readme', 'read_file', { path: 'README.md' }) : message([{ type: 'text', text: 'done' }], 'stop') };
    },
  });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  const command = (action, input = {}) => runtime.command({ action, client: 'plugin-hooks-test', ...input });
  const runner = await command('registerRunner', { name: 'Fixture', kind: 'local', repository: work, projectIds: ['agent-platform'] });
  await command('installPlugin', { runnerId: runner.id, source: { kind: 'path', path: source }, trusted: true });
  const { sessionId } = await command('createConversation', { requestId: 'hooks-chat', projectId: 'agent-platform', placement: { mode: 'pinned', runnerId: runner.id } });
  await command('claim', { sessionId });
  await command('start', { sessionId, text: 'Read the files', model: 'test', requestId: 'hooks-turn' });
  const done = await until(async () => { const s = (await runtime.snapshot(sessionId)).sessions[0]; return s.status === 'awaiting_review' || s.status === 'failed' ? s : null; });
  const results = done.events.filter((e) => e.type === 'tool_result');
  assert.equal(results[0].isError, true);
  assert.match(results[0].output.error, /A plugin hook blocked this\. guard: Secrets stay out of chats\./);
  assert.equal(results[1].isError, false);
  const last = JSON.stringify(prompts.at(-1));
  assert.match(last, /Plugin hooks: Summarise, do not paste\./);
});
