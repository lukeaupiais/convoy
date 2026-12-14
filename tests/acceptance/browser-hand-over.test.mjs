import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

test('an agent hands the browser to the person and carries on once they give it back', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-browser-hand-over-'));
  const calls = [
    { name: 'browser_read', arguments: {} },
    { name: 'browser_hand_over', arguments: { reason: 'Solve the CAPTCHA on the application form.' } },
  ];
  let requests = 0;
  let solved = false;
  let afterHandOver;
  const runtime = await createRuntime({
    directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    browser: {
      frame() {},
      async close() {},
      async closeAll() {},
      async read() {
        return { url: 'https://jobs.example.com/apply', title: solved ? 'Ready to submit' : 'Verify you are human', text: '' };
      },
    },
    async *generate(input) {
      const call = calls[requests++];
      if (requests === 3) afterHandOver = JSON.parse(input.prompt.messages.findLast(m => m.role === 'toolResult').content[0].text);
      const content = call
        ? [{ type: 'toolCall', id: `call-${requests}`, ...call }]
        : [{ type: 'text', text: 'Submitting now.' }];
      yield { type: 'result', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: 'stop' } };
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const act = (action, input = {}) => runtime.command({ action, client: 'hand-over-test', ...input });
  const profile = await act('publishProfile', {
    id: 'apply-test', name: 'Apply test', tools: ['convoy.browser_read', 'convoy.browser_hand_over'], skills: [],
  });
  const chat = await act('createConversation', { requestId: 'hand-over', projectId: 'agent-platform', placement: { mode: 'none' } });
  const sessionId = chat.sessionId;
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
  await act('setCapabilityProfile', { sessionId, profile: { id: profile.id, version: profile.version } });
  await act('setChatAccess', { sessionId, access: { files: 'read', internet: 'on', approvals: 'never' } });
  await act('sendMessage', { sessionId, requestId: 'apply', text: 'Apply to the job.', model: 'fixture', mode: 'queue' });

  const waiting = await until(s => s.pendingQuestion?.handover);
  assert.equal(waiting.status, 'waiting_question');
  assert.equal(waiting.browser.control, 'you', 'the person is in control while the agent waits');
  assert.match(waiting.pendingQuestion.question, /Solve the CAPTCHA/);
  assert.equal(requests, 2);

  solved = true;
  await act('controlBrowser', { sessionId, take: false });
  const done = await until(s => !s.control.busy && s.events.some(e => e.type === 'assistant'));
  assert.equal(done.browser.control, 'agent');
  assert.equal(done.pendingQuestion, null);
  assert.equal(afterHandOver.title, 'Ready to submit', 'the agent sees the page as the person left it');
});
