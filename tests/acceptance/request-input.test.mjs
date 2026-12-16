import { LEARN_NOTE } from '../../apps/daemon/src/modules/agents/index.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { checkInputAnswer, normalizeInputRequest } from '../../apps/daemon/src/control-plane/input-request.mjs';

async function chat(t, calls, { browser, tools = [] } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-request-input-'));
  const results = [];
  let requests = 0;
  const runtime = await createRuntime({
    directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    ...(browser ? { browser } : {}),
    async *generate(input) {
      const result = input.prompt.messages.findLast(m => m.role === 'toolResult');
      if (result) results.push(JSON.parse(result.content[0].text));
      const call = calls[requests++];
      const content = call
        ? [{ type: 'toolCall', id: `call-${requests}`, ...call }]
        : [{ type: 'text', text: 'Carrying on.' }];
      yield { type: 'result', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: 'stop' } };
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const act = (action, input = {}) => runtime.command({ action, client: 'request-input-test', ...input });
  const created = await act('createConversation', { requestId: 'ask', projectId: 'agent-platform', placement: { mode: 'none' } });
  const sessionId = created.sessionId;
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  const until = async (check) => {
    for (let i = 0; i < 300; i++) {
      const current = await session();
      if (check(current)) return current;
      await setTimeout(10);
    }
    const current = await session();
    assert.fail(JSON.stringify({ status: current.status, events: current.events.slice(-8) }));
  };
  await act('claim', { sessionId });
  if (tools.length) {
    const profile = await act('publishProfile', { id: 'ask-test', name: 'Ask test', tools, skills: [] });
    await act('setCapabilityProfile', { sessionId, profile: { id: profile.id, version: profile.version } });
    await act('setChatAccess', { sessionId, access: { files: 'read', internet: 'on', approvals: 'never' } });
  }
  await act('sendMessage', { sessionId, requestId: 'go', text: 'Apply to the job.', model: 'fixture', mode: 'queue' });
  return { act: (action, input) => act(action, { sessionId, ...input }), until, results };
}

test('an agent asks with a form and gets the chosen outcome and values back', async t => {
  const f = await chat(t, [{
    name: 'request_input',
    arguments: {
      message: 'Two questions the approved answers do not cover.',
      fields: [
        { id: 'degree', label: 'Bachelor degree completed?', type: 'choice', required: true, options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] },
        { id: 'city', label: 'City', type: 'text', required: true, maxLength: 120 },
      ],
      outcomes: [{ id: 'skip', label: 'Skip this role' }, { id: 'send', label: 'Send' }],
    },
  }]);
  const waiting = await f.until(s => s.pendingQuestion);
  assert.equal(waiting.status, 'waiting_question');
  assert.equal(waiting.pendingQuestion.question, 'Two questions the approved answers do not cover.');
  assert.deepEqual(waiting.pendingQuestion.outcomes.map(o => o.id), ['skip', 'send']);
  const questionId = waiting.pendingQuestion.id;
  await assert.rejects(f.act('answerQuestion', { questionId, values: { degree: 'no' } }), /city/);
  await assert.rejects(f.act('answerQuestion', { questionId, outcome: 'maybe' }), /offered outcomes/);
  await f.act('answerQuestion', { questionId, outcome: 'send', values: { degree: 'no', city: 'São Paulo' } });
  await f.until(s => !s.pendingQuestion && s.events.some(e => e.type === 'assistant'));
  assert.deepEqual(f.results[0], { outcome: 'send', values: { degree: 'no', city: 'São Paulo' }, memory: LEARN_NOTE }, 'the agent is reminded to save what will hold');
});

test('a plain question is answered in words', async t => {
  const f = await chat(t, [{ name: 'request_input', arguments: { message: 'Which format?' } }]);
  const waiting = await f.until(s => s.pendingQuestion);
  assert.deepEqual(waiting.pendingQuestion.fields.map(field => field.id), ['answer']);
  await f.act('answerQuestion', { questionId: waiting.pendingQuestion.id, values: { answer: 'Markdown' } });
  await f.until(s => !s.pendingQuestion && s.events.some(e => e.type === 'assistant'));
  assert.deepEqual(f.results[0], { outcome: 'send', values: { answer: 'Markdown' }, memory: LEARN_NOTE });
});

test('show browser hands the person the browser until they answer', async t => {
  let solved = false;
  const f = await chat(t, [
    { name: 'browser_read', arguments: {} },
    { name: 'request_input', arguments: { message: 'Enter the code the form emailed you, then press Done.', show: 'browser', outcomes: [{ id: 'done', label: 'Done' }] } },
  ], {
    tools: ['convoy.browser_read'],
    browser: {
      frame() {},
      async close() {},
      async closeAll() {},
      async read() {
        return { url: 'https://jobs.example.com/apply', title: solved ? 'Ready to submit' : 'Verify you are human', text: '' };
      },
    },
  });
  const waiting = await f.until(s => s.pendingQuestion);
  assert.equal(waiting.browser.control, 'you', 'the person is in control while the agent waits');
  assert.deepEqual(waiting.pendingQuestion.fields, []);
  solved = true;
  await f.act('answerQuestion', { questionId: waiting.pendingQuestion.id, outcome: 'done' });
  const done = await f.until(s => !s.pendingQuestion && s.events.some(e => e.type === 'assistant'));
  assert.equal(done.browser.control, 'agent');
  assert.deepEqual(f.results.at(-1), { outcome: 'done', values: {}, memory: LEARN_NOTE });
});

test('requests are checked before anyone is asked', () => {
  assert.throws(() => normalizeInputRequest({ message: 'Look', show: 'browser' }), /browser is closed/);
  assert.throws(() => normalizeInputRequest({ message: 'Hi', reason: 'x' }), /does not take reason/);
  assert.throws(() => normalizeInputRequest({ message: 'Hi', outcomes: [] }), /one to four outcomes/);
  assert.throws(() => normalizeInputRequest({ message: 'Hi', fields: [{ id: 'a', label: 'A', type: 'file' }] }), /supported types/);
  const request = normalizeInputRequest({ message: 'Pick', fields: [{ id: 'n', label: 'N', type: 'number', required: true }], outcomes: [{ id: 'skip', label: 'Skip' }, { id: 'ok', label: 'OK' }] });
  assert.deepEqual(checkInputAnswer(request, { outcome: 'skip' }), { outcome: 'skip', values: {} }, 'only the primary outcome needs required fields');
  assert.deepEqual(checkInputAnswer(request, { values: { n: 3 } }), { outcome: 'ok', values: { n: 3 } });
  assert.throws(() => checkInputAnswer(request, { values: { n: 'three' } }));
});

test('a run waiting on a person takes no agent slot, so other work still starts', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-request-input-slot-'));
  const runtime = await createRuntime({
    directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    async *generate(input) {
      const asked = input.prompt.messages.some(m => m.role === 'toolResult');
      const last = input.prompt.messages.findLast(m => m.role === 'user');
      const text = typeof last.content === 'string' ? last.content : last.content.map(c => c.text).join('');
      const content = text.includes('ask me') && !asked
        ? [{ type: 'toolCall', id: 'ask-1', name: 'request_input', arguments: { message: 'Which city?' } }]
        : [{ type: 'text', text: 'Done.' }];
      yield { type: 'result', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: 'stop' } };
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const act = (action, input = {}) => runtime.command({ action, client: 'request-input-slot', ...input });
  await act('setScheduler', { maxConcurrent: 1 });
  const start = async (requestId, text) => {
    const { sessionId } = await act('createConversation', { requestId, projectId: 'agent-platform', placement: { mode: 'none' } });
    await act('claim', { sessionId });
    await act('sendMessage', { sessionId, requestId: `${requestId}-msg`, text, model: 'fixture', mode: 'queue' });
    return sessionId;
  };
  const until = async (sessionId, check) => {
    for (let i = 0; i < 300; i++) {
      const s = (await runtime.snapshot(sessionId)).sessions[0];
      if (check(s)) return s;
      await setTimeout(10);
    }
    const s = (await runtime.snapshot(sessionId)).sessions[0];
    assert.fail(JSON.stringify({ status: s.status, queueReason: s.queueReason, events: s.events.slice(-5) }));
  };
  const waiting = await start('waiting', 'Please ask me something.');
  await until(waiting, s => s.pendingQuestion);
  const other = await start('other', 'Say hello.');
  await until(other, s => s.events.some(e => e.type === 'assistant'));
});
