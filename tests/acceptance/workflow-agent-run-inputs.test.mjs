import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

test('a standalone agent sees only the declared run input fields selected by its node', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-agent-run-input-'));
  const calls = [];
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    async *generate(input) {
      calls.push(input.prompt.messages);
      yield { type: 'result', message: { role: 'assistant', content: [{
        type: 'toolCall', id: 'submit', name: 'submit_step',
        arguments: { summary: 'Inspected the input', artifacts: [], outcome: 'success' },
      }], stopReason: 'toolUse', timestamp: Date.now() } };
    },
    runners: { close: async () => {}, execute: async () => assert.fail('Agent input must not require a runner') },
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const projectId = 'agent-platform';
  const act = (action, params = {}) => runtime.command({ action, client: 'agent-run-input', ...params });
  function definition(id, fields) {
    return {
      id, name: id, edges: [],
      runInputSchema: {
        type: 'object',
        properties: { source: { type: 'string' }, internal: { type: 'string' } },
        required: ['source', 'internal'],
      },
      nodes: [{
        id: 'inspect', name: 'Inspect source', kind: 'agent', model: 'fixture', permissions: 'none',
        prompt: 'Inspect the source.', ...(fields ? { runInputFields: fields } : {}),
      }],
    };
  }
  await assert.rejects(act('saveWorkflow', { projectId, workflow: definition('invalid', ['missing']) }),
    /unique, declared workflow run input fields/);

  async function run(id, fields) {
    await act('saveWorkflow', { projectId, workflow: definition(id, fields) });
    const { workflowRunId } = await act('startWorkflowRun', {
      projectId, workflowId: id, workflowVersion: 1,
      runInput: { source: 'source-for-this-run', internal: 'unselected-internal-data' },
    });
    for (let i = 0; i < 200; i++) {
      const current = await act('getWorkflowRun', { workflowRunId });
      if (current.status === 'completed') return;
      assert.notEqual(current.status, 'failed', JSON.stringify(current));
      await setTimeout(10);
    }
    assert.fail('Agent workflow did not complete');
  }

  await run('selected-input', ['source']);
  await run('default-input');
  assert.equal(calls.length, 2);
  assert.match(JSON.stringify(calls[0]), /source-for-this-run/);
  assert.doesNotMatch(JSON.stringify(calls[0]), /unselected-internal-data/);
  assert.doesNotMatch(JSON.stringify(calls[1]), /source-for-this-run|unselected-internal-data/);
});
