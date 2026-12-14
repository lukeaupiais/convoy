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

test('an email challenge permits verification once and keeps ordinary form mutations locked', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-browser-email-'));
  const results = [];
  const dispatched = [];
  const submit = { ref: 2, label: 'Submit application', confirmationTexts: ['Thank you for applying'] };
  const verify = { codeRef: 1, code: '736214', ref: 2, label: 'Verify email' };
  const calls = [
    ['browser_verify_email', verify],
    ['browser_submit_form', submit],
    ['browser_fill', { fields: [{ ref: 1, text: 'other value' }] }],
    ['browser_verify_email', verify],
    ['browser_verify_email', verify],
    ['browser_submit_form', submit],
  ];
  let request = 0;
  const runtime = await createRuntime({
    directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    browser: {
      frame() {},
      async close() {},
      async closeAll() {},
      async submitForm(_key, args, _gates, { beforeClick, emailChallengeUrl }) {
        await beforeClick();
        dispatched.push(args.label);
        const url = 'https://jobs.example.com/confirm';
        if (!emailChallengeUrl) return { status: 'awaiting_email_code', url, text: 'Check your email' };
        assert.equal(emailChallengeUrl, url);
        assert.deepEqual(args.confirmationTexts, submit.confirmationTexts);
        return { status: 'confirmed', url, text: 'Thank you for applying' };
      },
    },
    async *generate(input) {
      if (request) {
        const result = input.prompt.messages.findLast(message => message.role === 'toolResult');
        results.push(JSON.parse(result.content[0].text));
      }
      const next = calls[request++];
      const content = next
        ? [{ type: 'toolCall', id: `test-${request}`, name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Application confirmed.' }];
      yield { type: 'result', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: 'stop' } };
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const act = (action, input = {}) => runtime.command({ action, client: 'browser-submit-test', ...input });
  const profile = await act('publishProfile', {
    id: 'email-test', name: 'Email test', tools: ['convoy.browser_submit_form', 'convoy.browser_verify_email', 'convoy.browser_fill'], skills: [],
  });
  const { sessionId } = await act('createConversation', { requestId: 'email-test', projectId: 'agent-platform', placement: { mode: 'none' } });
  await act('claim', { sessionId });
  await act('setCapabilityProfile', { sessionId, profile: { id: profile.id, version: profile.version } });
  await act('setChatAccess', { sessionId, access: { files: 'read', internet: 'sites', approvals: 'never' } });
  await act('sendMessage', { sessionId, requestId: 'apply', text: 'Submit the fixture form.', model: 'fixture', mode: 'queue' });
  for (let i = 0; i < 250 && results.length < calls.length; i++) await setTimeout(10);
  assert.deepEqual(dispatched, ['Submit application', 'Verify email']);
  assert.match(results[0].error, /no fresh, unused email challenge/i);
  assert.equal(results[1].status, 'awaiting_email_code');
  assert.match(results[2].error, /submission was attempted/i);
  assert.equal(results[3].status, 'confirmed');
  assert.match(results[4].error, /no fresh, unused email challenge/i);
  assert.equal(results[5].alreadyAttempted, true);
  const events = (await runtime.snapshot(sessionId)).sessions[0].events;
  assert.ok(events.filter(e => e.type === 'tool_requested' && e.tool === 'browser_verify_email')
    .every(e => e.args.code === '[redacted]'));
});
