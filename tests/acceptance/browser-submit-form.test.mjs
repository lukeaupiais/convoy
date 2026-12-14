import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

test('a browser submission with an uncertain response is never dispatched again after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-browser-submit-'));
  let runtime;
  let submissions = 0;
  const results = [];
  let modelRequests = 0;
  const args = { ref: 1, label: 'Submit form', confirmationTexts: ['Your request was received'] };
  const opts = {
    directory, persistenceBackend: 'sqlite', models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    browser: {
      frame() {},
      async close() {},
      async closeAll() {},
      async submitForm(_key, _args, _gates, { beforeClick }) {
        await beforeClick();
        submissions++;
        throw new Error('Browser disconnected after clicking');
      },
    },
    async *generate(input) {
      modelRequests++;
      let content;
      if (modelRequests % 2 === 1) {
        assert.ok(input.tools.some(tool => tool.name === 'browser_submit_form'));
        content = [{ type: 'toolCall', id: `submit-${modelRequests}`, name: 'browser_submit_form', arguments: args }];
      } else {
        const previous = input.prompt.messages.findLast(message => message.role === 'toolResult');
        results.push(JSON.parse(previous.content[0].text));
        content = [{ type: 'text', text: 'Checked the browser outcome.' }];
      }
      yield { type: 'result', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: 'stop' } };
    },
  };
  t.after(async () => {
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
  });
  runtime = await createRuntime(opts);
  const act = (action, input = {}) => runtime.command({ action, client: 'browser-submit-test', ...input });
  const profile = await act('publishProfile', { id: 'form-test', name: 'Form test', tools: ['convoy.browser_submit_form'], skills: [] });
  const chat = await act('createConversation', { requestId: 'safe-submit', projectId: 'agent-platform', placement: { mode: 'none' } });
  const sessionId = chat.sessionId;
  async function send(requestId) {
    await act('claim', { sessionId });
    await act('sendMessage', { sessionId, requestId, text: 'Submit this fixture form.', model: 'fixture', mode: 'queue' });
    for (let i = 0; i < 200; i++) {
      const session = (await runtime.snapshot(sessionId)).sessions[0];
      if (!session.control.busy && session.events.some(event => event.type === 'assistant') &&
          results.length === (requestId === 'first' ? 1 : 2)) return;
      await setTimeout(10);
    }
    const session = (await runtime.snapshot(sessionId)).sessions[0];
    assert.fail(JSON.stringify({ status: session.status, events: session.events.slice(-10), results }));
  }
  await act('claim', { sessionId });
  await act('setCapabilityProfile', { sessionId, profile: { id: profile.id, version: profile.version } });
  await act('setChatAccess', { sessionId, access: { files: 'read', internet: 'sites', approvals: 'never' } });
  await send('first');
  assert.equal(submissions, 1);
  assert.match(results[0].error, /disconnected after clicking/);
  await runtime.close();
  runtime = await createRuntime(opts);
  await send('second');
  assert.equal(submissions, 1);
  assert.equal(results[1].alreadyAttempted, true);
  assert.equal(results[1].status, 'unconfirmed');
});
