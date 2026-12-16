import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

const ask = [{ type: 'toolCall', id: 'question', name: 'request_input', arguments: { message: 'Which record?' } }];
const submit = [{ type: 'toolCall', id: 'submit', name: 'submit_step', arguments: { summary: 'Assessed the record', artifacts: [], outcome: 'success' } }];

/** A daemon whose model asks first and then follows `reply`; it can be stopped and started again on the same data. */
async function daemon(t, { workflow = false, reply }) {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-input-restart-'));
  const requests = [];
  const options = {
    directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    async *generate(input) {
      requests.push(structuredClone(input.prompt.messages));
      const content = requests.length === 1 ? ask : reply(input);
      yield { type: 'result', message: { role: 'assistant', content, stopReason: 'stop', timestamp: Date.now() } };
    },
  };
  let runtime = await createRuntime(options);
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const act = (action, input = {}) => runtime.command({ action, client: 'input-restart-test', ...input });
  const { sessionId } = await act('createConversation', { requestId: 'restart', projectId: 'agent-platform', placement: { mode: 'none' } });
  const command = (action, input = {}) => act(action, { sessionId, ...input });
  await command('claim');
  if (workflow) {
    await act('saveWorkflow', { workflow: { id: 'assess-record', name: 'Assess record', nodes: [
      { id: 'assess', kind: 'agent', model: 'fixture', name: 'Assess', prompt: 'Assess the record and submit.', maxRounds: 8 },
      { id: 'review', kind: 'human', name: 'Review', prompt: 'Review it.' },
    ], edges: [{ id: 'review', from: 'assess', to: 'review', outcome: 'success' }] } });
    await command('configure', { workflow: 'assess-record' });
    await command('startWorkflow');
  } else {
    await command('sendMessage', { requestId: 'go', text: 'Find the record.', model: 'fixture', mode: 'queue' });
  }
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  const until = async (check) => {
    for (let i = 0; i < 400; i++) {
      const current = await session();
      if (check(current)) return current;
      await setTimeout(10);
    }
    const current = await session();
    assert.fail(JSON.stringify({ status: current.status, events: current.events.slice(-8) }));
  };
  const restart = async (between) => {
    await runtime.close();
    await between?.();
    runtime = await createRuntime(options);
    await command('claim');
  };
  return { options, requests, command, session, until, restart };
}

const toolResults = messages => messages.filter(m => m.role === 'toolResult' && m.toolName === 'request_input');

test('a workflow step waiting on a person keeps its question across a restart and carries on once answered', async t => {
  const f = await daemon(t, { workflow: true, reply: () => submit });
  await f.until(s => s.pendingQuestion);
  await f.restart();
  const waiting = await f.session();
  assert.equal(waiting.status, 'waiting_question');
  assert.equal(waiting.flow.status, 'running');
  assert.equal(waiting.pendingQuestion.question, 'Which record?');
  assert.ok(waiting.events.some(e => e.type === 'question_kept'));
  await setTimeout(100);
  assert.equal(f.requests.length, 1, 'nothing runs before the answer');
  await f.command('answerQuestion', { questionId: waiting.pendingQuestion.id, values: { answer: 'The first one' } });
  const done = await f.until(s => s.status === 'waiting_gate');
  assert.equal(done.pendingQuestion, null);
  const messages = f.requests[1];
  assert.deepEqual(toolResults(messages).map(m => JSON.parse(m.content[0].text)), [{ outcome: 'send', values: { answer: 'The first one' } }]);
  assert.ok(!JSON.stringify(messages).includes('outcome is unknown'), 'the call was not written off as lost');
  assert.equal(messages.filter(m => m.role === 'user' && /Assess the record/.test(JSON.stringify(m.content))).length, 1, 'the step prompt is not sent again');
});

test('a chat waiting on a person keeps its question across a restart', async t => {
  const f = await daemon(t, { reply: () => [{ type: 'text', text: 'Found it.' }] });
  await f.until(s => s.pendingQuestion);
  await f.restart();
  const waiting = await f.session();
  assert.equal(waiting.status, 'waiting_question');
  await f.command('answerQuestion', { questionId: waiting.pendingQuestion.id, values: { answer: 'Invoice 12' } });
  await f.until(s => s.events.some(e => e.type === 'assistant' && /Found it/.test(JSON.stringify(e))));
  assert.deepEqual(JSON.parse(toolResults(f.requests[1])[0].content[0].text), { outcome: 'send', values: { answer: 'Invoice 12' } });
});

test('stopping a run whose question outlived a restart withdraws the question', async t => {
  const f = await daemon(t, { reply: () => [{ type: 'text', text: 'Carrying on.' }] });
  await f.until(s => s.pendingQuestion);
  await f.restart();
  const waiting = await f.session();
  await f.command('stop');
  const stopped = await f.session();
  assert.equal(stopped.pendingQuestion, null);
  assert.equal(stopped.status, 'interrupted');
  await assert.rejects(f.command('answerQuestion', { questionId: waiting.pendingQuestion.id, values: { answer: 'Late' } }), /no longer pending/);
  const state = JSON.parse(await readFile(join(f.options.directory, 'state.json'), 'utf8'));
  const messages = Object.values(state.sessions).flatMap(s => Object.values(s.agentSessions).flatMap(r => r.messages));
  assert.equal(toolResults(messages).length, 1, 'the call has exactly one result');
  assert.equal(toolResults(messages)[0].isError, true);
});

test('a question recorded before questions remembered their call is dropped on restart', async t => {
  const f = await daemon(t, { reply: () => [{ type: 'text', text: 'Carrying on.' }] });
  await f.until(s => s.pendingQuestion);
  // Older state has no call ID on its question, so nothing could carry its answer.
  await f.restart(async () => {
    const path = join(f.options.directory, 'state.json');
    const state = JSON.parse(await readFile(path, 'utf8'));
    for (const session of Object.values(state.sessions)) delete session.pendingQuestion?.callId;
    await writeFile(path, JSON.stringify(state));
  });
  const s = await f.session();
  assert.equal(s.pendingQuestion, null);
  assert.equal(s.status, 'interrupted');
});

test('a run a restart left waiting on a person takes no agent slot', async t => {
  const f = await daemon(t, { reply: () => [{ type: 'text', text: 'Carrying on.' }] });
  const waiting = await f.until(s => s.pendingQuestion);
  // An automation's run comes back from a restart with its attempt's outcome unresolved.
  await f.restart(async () => {
    const path = join(f.options.directory, 'state.json');
    const state = JSON.parse(await readFile(path, 'utf8'));
    state.workflowRuns = { ...state.workflowRuns, 'run-waiting': {
      id: 'run-waiting', independentRun: true, organizationId: 'personal', projectId: 'agent-platform',
      sessionId: waiting.id, status: 'ready', flow: { status: 'interrupted' }, attempt: { status: 'uncertain', nodeId: 'apply' },
    } };
    state.scheduler = { maxConcurrent: 1 };
    state.schedulers = { personal: { maxConcurrent: 1 } };
    await writeFile(path, JSON.stringify(state));
  });
  assert.ok((await f.session()).pendingQuestion);
  const other = await f.command('createConversation', { requestId: 'other', projectId: 'agent-platform', placement: { mode: 'none' } });
  const act = (action, input) => f.command(action, { sessionId: other.sessionId, ...input });
  await act('claim');
  await act('sendMessage', { requestId: 'other-go', text: 'Say hello.', model: 'fixture', mode: 'queue' });
  for (let i = 0; i < 300 && f.requests.length < 2; i++) await setTimeout(10);
  assert.equal(f.requests.length, 2, 'the other chat ran');
});
