import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

const message = (content, stopReason) => ({ role: 'assistant', content, stopReason, timestamp: Date.now() });
const calls = (...list) =>
  message(list.map(([id, name, args]) => ({ type: 'toolCall', id, name, arguments: args })), 'toolUse');
const text = (value) => message([{ type: 'text', text: value }], 'stop');
const until = async (read) => {
  for (let attempt = 0; attempt < 500; attempt++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out');
};

/** A model that answers as a helper when briefed as one, and otherwise follows `parent`. */
async function setup(t, parent) {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-helpers-'));
  const prompts = [];
  let round = 0;
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* (input) {
      const prompt = JSON.stringify(input.prompt.messages);
      const helper = prompt.match(/Look at (\w+)/);
      if (helper && prompt.includes('You are a helper')) {
        yield { type: 'result', message: text(`${helper[1]} is fine`) };
        return;
      }
      prompts.push(prompt);
      yield { type: 'result', message: parent(++round, prompt) };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) => runtime.command({ action, client: 'helpers-test', ...input });
  const { sessionId } = await command('createConversation', { requestId: 'helpers-chat', projectId: 'agent-platform' });
  await command('claim', { sessionId });
  await command('start', { sessionId, requestId: 'go', text: 'Check the app', model: 'test' });
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  return { runtime, session, prompts, rounds: () => round };
}

test('a chat agent starts helpers in parallel and waits for their reports', async (t) => {
  const { runtime, session, prompts } = await setup(t, (round) =>
    round === 1
      ? calls(
          ['h-1', 'start_helper', { title: 'Auth', task: 'Look at auth' }],
          ['h-2', 'start_helper', { title: 'Billing', task: 'Look at billing' }],
        )
      : round === 2
        ? calls(['w-1', 'wait_for_helpers', {}])
        : text('Both are fine'),
  );
  await until(async () => (await session()).events.some((e) => e.type === 'assistant' && e.text === 'Both are fine'));
  const s = await session();
  assert.deepEqual(s.helpers.map((h) => [h.title, h.status]), [['Auth', 'done'], ['Billing', 'done']]);
  assert.equal(s.events.filter((e) => e.type === 'helper_started').length, 2);
  const waited = s.events.find((e) => e.type === 'tool_result' && e.tool === 'wait_for_helpers');
  assert.deepEqual(waited.output.reports.map((r) => r.report).sort(), ['auth is fine', 'billing is fine']);
  assert.match(prompts.at(-1), /auth is fine/);
  const { conversations } = await runtime.snapshot();
  assert.equal(conversations.filter((c) => c.helperOf === s.id).length, 2);
});

test('an idle chat gets its helpers’ reports when they finish, without a message from you', async (t) => {
  const { session, prompts } = await setup(t, (round, prompt) =>
    round === 1
      ? calls(['h-1', 'start_helper', { title: 'Docs', task: 'Look at docs' }])
      : round === 2
        ? text('Started a helper')
        : text(prompt.includes('docs is fine') ? 'Docs are fine' : 'No report'),
  );
  await until(async () => (await session()).events.some((e) => e.type === 'assistant' && e.text === 'Docs are fine'));
  const s = await session();
  assert.equal(s.events.filter((e) => e.type === 'user').length, 1);
  assert.ok(s.events.some((e) => e.type === 'helper_finished' && e.title === 'Docs' && e.status === 'done'));
  assert.match(prompts.at(-1), /Background helper reports/);
});

test('helpers of a chat that works in its project’s repository read the same repository, and leave tickets alone', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-helpers-repo-'));
  const helperPrompts = [];
  let round = 0;
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: {
      execute: async (_runner, request) => {
        if (request.action === 'probe') return { repository: '/fixture', tools: ['read_file', 'list_files', 'search_files'] };
        if (request.action === 'provision') return { path: `/fixture/${request.workspaceId}`, branch: request.workspaceId };
        if (request.action === 'diff') return { digest: 'same' };
        return { content: 'export const ok = true;\n' };
      },
    },
    generate: async function* (input) {
      const prompt = JSON.stringify(input.prompt);
      if (prompt.includes('You are a helper')) {
        helperPrompts.push(input.prompt);
        yield { type: 'result', message: text('auth is fine') };
        return;
      }
      round++;
      yield {
        type: 'result',
        message:
          round === 1
            ? calls(['h-1', 'start_helper', { title: 'Auth', task: 'Look at auth' }])
            : round === 2
              ? calls(['w-1', 'wait_for_helpers', {}])
              : text('Done'),
      };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) => runtime.command({ action, client: 'helpers-test', ...input });
  const runner = await command('registerRunner', { name: 'Fixture', kind: 'local', repository: '/fixture', projectIds: ['agent-platform'] });
  const project = (await runtime.snapshot()).projects.find((p) => p.id === 'agent-platform');
  await command('setPlacement', { projectId: project.id, revision: project.revision, placement: { mode: 'pinned', runnerId: runner.id } });
  const { sessionId } = await command('createConversation', { requestId: 'helpers-repo', projectId: 'agent-platform', placement: { mode: 'inherit' } });
  await command('claim', { sessionId });
  await command('start', { sessionId, requestId: 'go', text: 'Check the app', model: 'test' });
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  await until(async () => (await session()).events.some((e) => e.type === 'assistant' && e.text === 'Done'));
  assert.equal(helperPrompts.length, 1);
  const texts = [];
  JSON.stringify(helperPrompts[0], (_key, value) => (typeof value === 'string' && texts.push(value), value));
  const policy = JSON.parse(texts.join('\n').match(/Tool policy for this turn[^\n]*\n(\{[^\n]*\})/)[1]);
  assert.ok(policy.available.includes('read_file'), 'the helper can read the repository');
  for (const name of ['create_ticket', 'update_ticket', 'move_ticket', 'request_execution'])
    assert.ok(policy.blocked.some((b) => b.name === name), `${name} is blocked for helpers`);
});
