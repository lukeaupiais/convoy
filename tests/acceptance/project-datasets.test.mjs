import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

const schema = {
  type: 'object', properties: { status: { type: 'string' } }, required: ['status'],
};

test('shared project datasets enforce schema, isolate projects, and persist workflow writes across runs', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-datasets-'));
  const options = {
    directory, persistenceBackend: 'sqlite', models: [],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    generate: async function* () { assert.fail('Dataset activities should never acquire a model.'); },
    runners: { close: async () => {}, execute: async () => assert.fail('Dataset activities should never acquire a runner.') },
  };
  let runtime = await createRuntime(options);
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const projectId = 'agent-platform';
  const dataset = 'observations';
  const act = (action, input = {}) => runtime.command({ action, client: 'dataset-test', ...input });
  const command = (action, input = {}) => act(action, { projectId, dataset, ...input });

  const created = await command('createProjectDataset', { schema });
  assert.equal(created.dataset, dataset);
  assert.deepEqual(await command('createProjectDataset', { schema }), created);
  assert.equal((await act('listProjectDatasets', { projectId })).length, 1);
  await assert.rejects(command('createProjectDataset', { schema: { type: 'object', properties: {} } }), /different schema/);
  await assert.rejects(command('putDatasetRecord', { key: 'a', value: { status: 1 }, expectedRevision: 0 }), /expected string/);
  const input = { key: 'a', value: { status: 'new' }, expectedRevision: 0,
    nextCheckAt: '2026-12-10T00:00:00Z', requestId: 'request-a' };
  const first = await command('putDatasetRecord', input);
  assert.deepEqual(first, { key: 'a', revision: 1, outcome: 'written' });
  assert.deepEqual(await command('putDatasetRecord', input), first);
  await assert.rejects(command('putDatasetRecord', { ...input, value: { status: 'changed' } }), /different input/);

  const competing = await Promise.all(['verified', 'updated'].map(status =>
    command('putDatasetRecord', { key: 'a', value: { status }, expectedRevision: 1, nextCheckAt: input.nextCheckAt })));
  assert.deepEqual(competing.map(result => result.outcome).sort(), ['conflict', 'written']);
  const unchanged = await command('getDatasetRecord', { key: 'a' });
  assert.equal((await command('putDatasetRecord', {
    key: 'a', value: unchanged.record.value, expectedRevision: 2, nextCheckAt: input.nextCheckAt,
  })).outcome, 'unchanged');
  await command('putDatasetRecord', { key: 'c', value: { status: 'new' }, expectedRevision: 0, nextCheckAt: input.nextCheckAt });
  const cutoff = '2026-12-11T00:00:00Z';
  const page = await command('listDatasetRecords', { dueBefore: cutoff, limit: 1 });
  assert.equal(page.afterKey, 'a');
  assert.deepEqual((await command('listDatasetRecords', { dueBefore: cutoff, afterKey: page.afterKey })).records.map(r => r.key), ['c']);

  const other = await act('saveProject', { name: 'Shipping' });
  await act('createProjectDataset', { projectId: other.id, dataset, schema });
  assert.deepEqual(await act('getDatasetRecord', { projectId: other.id, dataset, key: 'a' }), { found: false });

  const workload = await act('createWorkloadIdentity', { organizationId: 'personal', displayName: 'Shipping writer' });
  const principal = { kind: 'workload', workloadIdentityId: workload.id };
  await act('createMembership', { organizationId: 'personal', principal,
    scope: { kind: 'organization', organizationId: 'personal' }, roles: ['member'] });
  await act('createMembership', { organizationId: 'personal', principal,
    scope: { kind: 'project', projectId: other.id }, roles: ['contributor'] });
  const restricted = (action, input) => runtime.command({ action, client: 'shipping-writer', ...input }, principal);
  await restricted('selectActiveContext', { context: { organizationId: 'personal', projectId: other.id } });
  await assert.rejects(restricted('getDatasetRecord', { projectId, dataset, key: 'a' }), /Context is not available/);
  await assert.rejects(restricted('putDatasetRecord', { projectId, dataset, key: 'a', value: input.value, expectedRevision: 2 }), /Context is not available/);

  function constant(value) { return { literal: value }; }
  const graph = (id, activity, values) => ({
    id, name: id, entryNode: 'record',
    nodes: [{ id: 'record', name: 'Record', kind: 'action', activity: { id: activity, revision: 1 },
      bindings: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, constant(value)])) }],
    edges: [],
  });
  const written = await act('saveWorkflow', { projectId, workflow: graph('record-observation', 'datasets.put-record',
    { dataset, key: 'work-order', value: { status: 'open' }, expectedRevision: 0 }) });
  assert.equal(written.version, 1);
  const started = await act('startWorkflowRun', { projectId, workflowId: 'record-observation', workflowVersion: 1 });
  async function waitForRun(id) {
    let run;
    for (let attempt = 0; attempt < 200; attempt++) {
      run = await act('getWorkflowRun', { workflowRunId: id });
      if (run.status === 'completed') return run;
      if (['failed', 'interrupted', 'cancelled'].includes(run.status)) assert.fail(JSON.stringify(run));
      await setTimeout(10);
    }
    assert.fail(JSON.stringify(run));
  }
  await waitForRun(started.workflowRunId);
  await runtime.close();
  runtime = await createRuntime(options);
  assert.deepEqual(await command('putDatasetRecord', input), first);
  const stored = await command('getDatasetRecord', { key: 'work-order' });
  assert.equal(stored.record.writer.workflowRunId, started.workflowRunId);
  assert.deepEqual(stored.record.value, { status: 'open' });

  const reader = graph('read-observation', 'datasets.get-record', { dataset, key: 'work-order' });
  reader.resultSchema = { type: 'object', properties: { found: { type: 'boolean' } }, required: ['found'] };
  reader.resultBindings = { found: { from: { kind: 'activity_output', nodeId: 'record', path: ['found'] } } };
  await act('saveWorkflow', { projectId, workflow: reader });
  const reading = await act('startWorkflowRun', { projectId, workflowId: reader.id, workflowVersion: 1 });
  await waitForRun(reading.workflowRunId);
  await act('claimWorkflowRun', { workflowRunId: reading.workflowRunId });
  const result = await act('getWorkflowRunResult', { workflowRunId: reading.workflowRunId });
  assert.equal(result.result.found, true);
});
