import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { createAgentBrowser } from '../../apps/daemon/src/adapters/agent-browser.mjs';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

test('a durable schedule reaches the built-in browser with the project’s approved site', {
  skip: !process.env.CONVOY_BROWSER_SCHEDULE_TEST_URL,
  timeout: 25000,
}, async t => {
  const url = new URL(process.env.CONVOY_BROWSER_SCHEDULE_TEST_URL);
  const directory = await mkdtemp(join(tmpdir(), 'convoy-scheduled-browser-'));
  let time = Date.parse('2026-01-01T00:00:00.000Z');
  let calls = 0;
  let runtime;
  let browser;
  const start = async () => {
    browser = createAgentBrowser();
    runtime = await createRuntime({
      directory, browser, clock: () => time, models: [{ id: 'fixture' }],
      auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
      generate: async function* (input) {
        const call = [
          { name: 'browser_open', arguments: { url: url.href } },
          { name: 'browser_screenshot', arguments: {} },
          { name: 'submit_step', arguments: { summary: 'Public page opened', artifacts: [], outcome: 'success' } },
        ][++calls - 1];
        assert.ok(input.tools.some(tool => tool.name === call.name));
        if (calls === 2) {
          const result = input.prompt.messages.findLast(message => message.role === 'toolResult');
          const payload = JSON.parse(result.content[0].text);
          assert.equal(result.isError, false);
          assert.ok(payload.title && payload.url.startsWith(url.origin));
        }
        if (calls === 3) {
          const result = input.prompt.messages.findLast(message => message.role === 'toolResult');
          assert.equal(result.toolName, 'browser_screenshot');
          const image = result.content.find(block => block.type === 'image');
          assert.equal(image.mimeType, 'image/jpeg');
          assert.ok(Buffer.from(image.data, 'base64').length > 1000, 'the model sees the page');
        }
        yield {
          type: 'result',
          message: {
            role: 'assistant', stopReason: 'stop', timestamp: Date.now(),
            content: [{ type: 'toolCall', id: 'fixture-' + calls, ...call }],
          },
        };
      },
    });
  };
  t.after(async () => { await runtime?.close(); await browser?.closeAll(); await rm(directory, { recursive: true, force: true }); });
  await start();
  const client = 'scheduled-browser-test';
  const act = (action, input = {}) => runtime.command({ action, client, ...input });
  let project = await act('saveProject', { name: 'Web status verification' });
  const context = { organizationId: 'personal', projectId: project.id };
  await act('selectActiveContext', { context });
  project = await act('addApprovedSite', { projectId: project.id, revision: project.revision, site: url.hostname });
  await act('setExecutionProfile', { projectId: project.id, revision: project.revision, profile: 'read/sites/ask' });
  const profile = await act('publishProfile', {
    id: 'website-observer', name: 'Website observer', tools: ['convoy.browser_open', 'convoy.browser_screenshot'], skills: [],
  });
  const workflow = await act('saveWorkflow', { projectId: context.projectId, workflow: {
    id: 'observe-website', name: 'Observe website', capabilityProfile: { id: profile.id, version: profile.version },
    nodes: [{ id: 'observe', name: 'Observe', kind: 'agent', permissions: 'none', model: 'fixture', prompt: 'Open the approved public page.' }],
    edges: [],
  } });
  await act('saveWorkflowSchedule', {
    name: 'Scheduled browser check', projectId: context.projectId, workflowId: workflow.id,
    workflowVersion: workflow.version, schedule: { kind: 'interval', everySeconds: 60, anchorAt: new Date(time).toISOString() },
    missedFirePolicy: 'coalesce_once', enabled: true,
  });
  time += 60_100;
  await runtime.tickWorkflowEvents();
  let run;
  for (let i = 0; i < 100; i++) {
    const snapshot = await runtime.snapshot(undefined, client);
    if (snapshot.workflowRuns[0]) run = await act('getWorkflowRun', { workflowRunId: snapshot.workflowRuns[0].id });
    if (run?.status === 'completed') break;
    if (run?.status === 'failed') break;
    await setTimeout(150);
  }
  const final = await runtime.snapshot(undefined, client);
  assert.equal(run?.status, 'completed', JSON.stringify({
    status: run?.status,
    events: final.sessions[0]?.events?.slice(-5),
  }));
  assert.equal(calls, 3);
  const sessionId = run.sessionId;
  await act('claimWorkflowRun', { workflowRunId: run.id });
  await act('claim', { sessionId });
  await act('controlBrowser', { sessionId, take: true });
  let session = (await runtime.snapshot(sessionId, client)).sessions[0];
  assert.equal(session.browser.control, 'you');
  const frame = session.browser.frame;
  await act('browserInput', { sessionId, kind: 'reload' });
  await act('controlBrowser', { sessionId, take: false });
  session = (await runtime.snapshot(sessionId, client)).sessions[0];
  assert.equal(session.browser.control, 'agent');
  assert.ok(session.browser.frame > frame);
  await runtime.close();
  await browser.closeAll();
  await start();
  await act('selectActiveContext', { context });
  await runtime.tickWorkflowEvents();
  assert.equal((await runtime.snapshot(undefined, client)).workflowRuns.length, 1);
  assert.equal(calls, 3);
});
