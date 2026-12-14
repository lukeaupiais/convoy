import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

test('a workflow run on a card gets the project files and the card attachments', { timeout: 20000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-project-files-'));
  let seen;
  const runtime = await createRuntime({
    directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    generate: async function* (input) {
      seen ??= input.prompt.messages.filter(message => message.role === 'user').map(message => JSON.stringify(message.content)).join('\n');
      yield { type: 'result', message: { role: 'assistant', stopReason: 'stop', timestamp: Date.now(),
        content: [{ type: 'toolCall', id: 'done', name: 'submit_step', arguments: { summary: 'Done', artifacts: [], outcome: 'success' } }] } };
    },
  });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  const client = 'project-files-test';
  const act = (action, input = {}) => runtime.command({ action, client, ...input });
  let project = await act('saveProject', { name: 'Job Search' });
  await act('selectActiveContext', { context: { organizationId: 'personal', projectId: project.id } });
  project = await act('attachProjectFile', { projectId: project.id, revision: project.revision, name: 'cv.txt',
    mime: 'text/plain', data: Buffer.from('Synthetic CV').toString('base64') });
  assert.equal(project.files[0].name, 'cv.txt');
  let ticket = await act('createTicket', { requestId: 'card-1', projectId: project.id, title: 'AI Engineer at Example' });
  ticket = await act('attachTicketFile', { taskId: ticket.id, revision: ticket.revision, name: 'posting.txt',
    mime: 'text/plain', data: Buffer.from('Remote, Brazil').toString('base64') });
  const workflow = await act('saveWorkflow', { projectId: project.id, workflow: {
    id: 'apply', name: 'Apply', nodes: [{ id: 'apply', name: 'Apply', kind: 'agent', permissions: 'none', model: 'fixture', prompt: 'Apply with the CV.' }], edges: [] } });
  const started = await act('startWorkflowRun', { projectId: project.id, workflowId: workflow.id, workflowVersion: workflow.version, activeTicketId: ticket.id });
  for (let i = 0; i < 100 && !seen; i++) await setTimeout(100);
  assert.ok(started);
  assert.match(seen ?? '', /cv\.txt/, 'the project file reaches the agent');
  assert.match(seen ?? '', /posting\.txt/, 'the card attachment reaches the agent');
  const removed = await act('removeProjectFile', { projectId: project.id, revision: project.revision, attachmentId: project.files[0].id });
  assert.deepEqual(removed.files, []);
});

test('a card can get a new workflow run after its last run ended', { timeout: 20000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-rerun-card-'));
  let calls = 0;
  const runtime = await createRuntime({
    directory, models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    generate: async function* () {
      calls++;
      yield { type: 'result', message: { role: 'assistant', stopReason: 'stop', timestamp: Date.now(),
        content: [{ type: 'toolCall', id: `done-${calls}`, name: 'submit_step', arguments: { summary: 'Done', artifacts: [], outcome: 'success' } }] } };
    },
  });
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  const act = (action, input = {}) => runtime.command({ action, client: 'rerun-test', ...input });
  const project = await act('saveProject', { name: 'Job Search' });
  await act('selectActiveContext', { context: { organizationId: 'personal', projectId: project.id } });
  const ticket = await act('createTicket', { requestId: 'card-rerun', projectId: project.id, title: 'AI Engineer at Example' });
  const workflow = await act('saveWorkflow', { projectId: project.id, workflow: {
    id: 'apply', name: 'Apply', nodes: [{ id: 'apply', name: 'Apply', kind: 'agent', permissions: 'none', model: 'fixture', prompt: 'Apply.' }], edges: [] } });
  const start = () => act('startWorkflowRun', { projectId: project.id, workflowId: workflow.id, workflowVersion: workflow.version, activeTicketId: ticket.id });
  const finished = async (id) => {
    for (let i = 0; i < 100; i++) {
      const run = (await runtime.snapshot()).workflowRuns.find(value => value.id === id);
      if (['completed', 'failed'].includes(run?.status)) return run;
      await setTimeout(100);
    }
  };
  const started = await start();
  const first = await finished(started.workflowRunId ?? started.id);
  assert.equal(first?.status, 'completed');
  const second = await start();
  const rerun = await finished(second.workflowRunId ?? second.id);
  assert.equal(rerun?.status, 'completed', 'the second run binds the card the first run held');
  assert.equal(calls, 2);
});
