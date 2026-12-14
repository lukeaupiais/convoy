import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkflows, normalizeWorkflow, activityDigest } from '../../apps/daemon/src/modules/workflows/index.mjs';

const event = {
  id: 'inventory.completed', revision: 1, label: 'Inventory completed',
  source: { owner: 'inventory' }, tenantScope: 'project',
  payload: [{ path: 'requestId', type: 'string', required: true }],
  correlationPaths: ['requestId'], maxPayloadBytes: 2048, manual: true,
};
const scheduleEvent = {
  id: 'workflow.schedule_fired', revision: 1, label: 'Schedule fired', source: { owner: 'workflows' },
  tenantScope: 'project', payload: [{ path: 'scheduleId', type: 'string', required: true },
    { path: 'scheduledFor', type: 'string', required: true }, { path: 'coveredThrough', type: 'string' }],
  correlationPaths: ['scheduleId'], maxPayloadBytes: 2048,
};

function fixture({ now = () => '2026-01-01T00:00:00.000Z', save = async () => {},
  linkedExecutionState = () => ({ busy: false, uncertain: false }) } = {}) {
  const workflow = { id: 'inventory-review', version: 1, organizationId: 'org-a', name: 'Inventory review', nodes: [
    { id: 'review', kind: 'human', name: 'Review', prompt: 'Review this inventory result.' },
  ], edges: [] };
  const rule = { id: 'inventory-subscription', revision: 3, name: 'Review inventory', organizationId: 'org-a',
    projectId: 'project-a', when: { event: event.id, eventRevision: event.revision }, if: [],
    then: { action: 'start_workflow', workflowId: workflow.id, workflowVersion: workflow.version },
    concurrency: { policy: 'independent', maxActiveRuns: 1, overflowPolicy: 'hold' }, enabled: true,
    principal: { kind: 'user', userId: 'operator-a' } };
  const state = { projects: [{ id: 'project-a', organizationId: 'org-a' }], workflows: [workflow], automations: [rule] };
  let starts = 0;
  const workflows = createWorkflows({ state, save, defaultWorkflow: workflow,
    normalize: normalizeWorkflow, validateBindings: () => {}, effects: {}, requestStop: async () => {},
    automations: { snapshot: () => [], validate: () => {} }, eventDescriptors: [event, scheduleEvent],
    engine: { async start(run) { starts++; run.flow = { workflowId: workflow.id, workflowVersion: workflow.version,
      nodeId: 'review', instance: `instance-${starts}`, status: 'waiting_gate', history: [] }; } },
    now, linkedExecutionState,
  });
  return { state, workflows, rule, get starts() { return starts; } };
}

test('explicit retry reconciles a failed acknowledgement to the already-created canonical run', async () => {
  let failRunSave = true;
  const f = fixture({ save: async () => {
    if (failRunSave && Object.keys(f.state?.workflowRuns ?? {}).length) {
      failRunSave = false;
      throw new Error('run persisted but acknowledgement was lost');
    }
  } });
  const accepted = await f.workflows.acceptEvent({ descriptor: { id: event.id, revision: 1 },
    source: { id: 'inventory.source-a', eventId: 'ack-loss' }, organizationId: 'org-a', projectId: 'project-a',
    payload: { requestId: 'ack-loss' }, correlation: { key: 'requestId', value: 'ack-loss' } });
  const [key, failed] = Object.entries(f.state.automationDecisionLedger).find(([, value]) => value.eventId === accepted.event.id);
  await assert.rejects(f.workflows.ensureRunForDecision(key), /acknowledgement was lost/);
  assert.equal(failed.status, 'failed');
  assert.equal(f.starts, 1);
  assert.equal(Object.keys(f.state.workflowRuns).length, 1);
  const originalRunId = failed.runId;
  const existing = f.state.workflowRuns[originalRunId];

  const reconciled = await f.workflows.retryEventDecision(key);
  assert.equal(reconciled.id, originalRunId);
  assert.equal(failed.status, 'started');
  assert.equal(failed.reconciledAt, '2026-01-01T00:00:00.000Z');
  assert.equal(f.starts, 1, 'acknowledgement recovery must not redispatch or create a second run');
  assert.equal((await f.workflows.ensureRunForDecision(key)).id, originalRunId);
  assert.equal(f.state.workflowRuns[originalRunId], existing);
  assert.equal(f.starts, 1);
});

test('a failed run releases subscription capacity for held retries and new events', async () => {
  const f = fixture();
  delete f.rule.concurrency; // The default hold policy must also release settled failures.
  async function accept(id) {
    const accepted = await f.workflows.acceptEvent({ descriptor: { id: event.id, revision: 1 },
      source: { id: 'inventory.source-a', eventId: id }, organizationId: 'org-a', projectId: 'project-a',
      payload: { requestId: id }, correlation: { key: 'requestId', value: id } });
    return Object.entries(f.state.automationDecisionLedger).find(([, value]) => value.eventId === accepted.event.id);
  }
  const [firstKey] = await accept('first');
  const first = await f.workflows.ensureRunForDecision(firstKey);
  const [heldKey, held] = await accept('held');
  assert.equal(held.status, 'held');
  f.state.workflowRuns[first.id].flow.status = 'failed';
  await f.workflows.retryEventDecision(heldKey);
  assert.equal((await f.workflows.ensureRunForDecision(heldKey)).id, held.runId);
  f.state.workflowRuns[held.runId].flow.status = 'failed';
  const [nextKey, next] = await accept('next');
  assert.equal(next.status, 'reserved');
  assert.equal((await f.workflows.ensureRunForDecision(nextKey)).id, next.runId);
  assert.equal(f.starts, 3);
});

for (const unresolved of ['uncertain-effect', 'busy-execution', 'uncertain-execution']) {
  test(`a failed run retains subscription capacity with ${unresolved}`, async () => {
    const f = fixture({ linkedExecutionState: () => ({ busy: unresolved === 'busy-execution',
      uncertain: unresolved === 'uncertain-execution' }) });
    async function accept(id) {
      const accepted = await f.workflows.acceptEvent({ descriptor: { id: event.id, revision: 1 },
        source: { id: 'inventory.source-a', eventId: id }, organizationId: 'org-a', projectId: 'project-a',
        payload: { requestId: id }, correlation: { key: 'requestId', value: id } });
      return Object.entries(f.state.automationDecisionLedger).find(([, value]) => value.eventId === accepted.event.id);
    }
    const [firstKey] = await accept('first');
    const first = await f.workflows.ensureRunForDecision(firstKey);
    const run = f.state.workflowRuns[first.id];
    run.flow.status = 'failed';
    if (unresolved === 'uncertain-effect') run.attempt = { status: 'uncertain', effect: 'durable-effect', dispatchStarted: true };
    const [key, decision] = await accept('second');
    assert.equal(decision.status, 'held');
    await assert.rejects(f.workflows.retryEventDecision(key), /active-run limit/);
    assert.equal(f.starts, 1);
  });
}

test('subscription reservations enforce capacity and explicit retry reuses the reserved run ID', async () => {
  const f = fixture();
  const first = await f.workflows.acceptEvent({ descriptor: { id: event.id, revision: 1 },
    source: { id: 'inventory.source-a', eventId: 'one' }, organizationId: 'org-a', projectId: 'project-a',
    payload: { requestId: 'one' }, correlation: { key: 'requestId', value: 'one' } });
  const second = await f.workflows.acceptEvent({ descriptor: { id: event.id, revision: 1 },
    source: { id: 'inventory.source-a', eventId: 'two' }, organizationId: 'org-a', projectId: 'project-a',
    payload: { requestId: 'two' }, correlation: { key: 'requestId', value: 'two' } });
  const [firstKey, firstDecision] = Object.entries(f.state.automationDecisionLedger).find(([, value]) => value.eventId === first.event.id);
  const [secondKey, secondDecision] = Object.entries(f.state.automationDecisionLedger).find(([, value]) => value.eventId === second.event.id);
  assert.equal(firstDecision.status, 'reserved');
  assert.equal(secondDecision.status, 'held');
  const firstRun = await f.workflows.ensureRunForDecision(firstKey);
  assert.equal(firstRun.id, firstDecision.runId);
  assert.equal(f.starts, 1);
  assert.equal(secondDecision.status, 'held', 'a later start must remain held while capacity is occupied');

  f.state.workflowRuns[firstRun.id].flow.status = 'completed';
  const retry = await f.workflows.retryEventDecision(secondKey);
  assert.equal(retry.runId, secondDecision.runId);
  const secondRun = await f.workflows.ensureRunForDecision(secondKey);
  assert.equal(secondRun.id, secondDecision.runId);
  assert.equal(f.starts, 2);
  assert.equal(Object.keys(f.state.workflowRuns).length, 2);
  assert.equal(activityDigest(secondRun.principal), activityDigest(f.rule.principal));
});

test('scheduler applies one shared work limit across due schedules', async () => {
  const f = fixture();
  for (const id of ['inventory-a', 'inventory-b']) await f.workflows.saveSchedule({
    id, revision: 0, name: id, organizationId: 'org-a', projectId: 'project-a',
    workflowId: 'inventory-review', workflowVersion: 1,
    principal: { kind: 'user', userId: 'operator-a' },
    schedule: { kind: 'interval', everySeconds: 60, anchorAt: '2026-01-01T00:00:00.000Z' },
    missedFirePolicy: 'coalesce_once', enabled: true,
  });
  const first = await f.workflows.processDueSchedules('2026-01-01T00:05:00.000Z', { limit: 1 });
  assert.equal(first.processed, 1);
  assert.equal(f.state.workflowEventJournal.length, 1);
  const second = await f.workflows.processDueSchedules('2026-01-01T00:05:00.000Z', { limit: 1 });
  assert.equal(second.processed, 1);
  assert.equal(f.state.workflowEventJournal.length, 2);
  assert.equal(new Set(f.state.workflowEventJournal.map(value => value.source.id)).size, 2);
});

test('calendar schedules use IANA local time and deterministic daylight-saving resolution', async () => {
  async function nextFireAt(current, schedule, id) {
    const f = fixture({ now: () => current });
    const saved = await f.workflows.saveSchedule({ id, revision: 0, name: id, organizationId: 'org-a', projectId: 'project-a',
      workflowId: 'inventory-review', workflowVersion: 1, principal: { kind: 'user', userId: 'operator-a' },
      schedule, missedFirePolicy: 'skip', enabled: true });
    return saved.nextFireAt;
  }

  assert.equal(await nextFireAt('2026-03-08T05:00:00.000Z',
    { kind: 'calendar', frequency: 'daily', localTime: '02:30', timeZone: 'America/New_York' }, 'spring-gap'),
  '2026-03-09T06:30:00.000Z', 'nonexistent local time is skipped');
  assert.equal(await nextFireAt('2026-11-01T04:00:00.000Z',
    { kind: 'calendar', frequency: 'daily', localTime: '01:30', timeZone: 'America/New_York' }, 'fall-overlap'),
  '2026-11-01T05:30:00.000Z', 'ambiguous local time chooses its earlier instant');
  assert.equal(await nextFireAt('2026-01-07T00:00:00.000Z',
    { kind: 'calendar', frequency: 'weekly', weekday: 1, localTime: '09:00', timeZone: 'UTC' }, 'weekly-monday'),
  '2026-01-12T09:00:00.000Z');
  assert.equal(await nextFireAt('2026-01-31T00:00:00.000Z',
    { kind: 'calendar', frequency: 'monthly', dayOfMonth: 1, localTime: '09:00', timeZone: 'UTC' }, 'monthly-first'),
  '2026-02-01T09:00:00.000Z');
});

test('activity dispatch persists the event eligibility cursor before an external producer can emit', async () => {
  const f = fixture();
  const run = { id: 'run-a', independentRun: true, projectId: 'project-a', organizationId: 'org-a',
    workflow: { id: 'inventory-review', version: 1 }, flow: { instance: 'instance-a', nodeId: 'snapshot' },
    eventEligibilityCursor: 0,
    attempt: { instance: 'instance-a', nodeId: 'snapshot', activityRef: { id: 'inventory.snapshot', revision: 1 },
      intent: { requestId: 'snapshot-a' }, effectKey: 'run-a:instance-a:snapshot', status: 'ready' } };
  f.state.workflowRuns = { [run.id]: run };
  await f.workflows.acceptEvent({ descriptor: { id: scheduleEvent.id, revision: 1 },
    source: { id: 'workflow-schedule.cursor', eventId: 'before-dispatch' }, organizationId: 'org-a', projectId: 'project-a',
    payload: { scheduleId: 'cursor', scheduledFor: '2026-01-01T00:00:00.000Z' } });
  assert.equal(f.workflows.eventJournal.cursor(), 1);
  await f.workflows.markActivityDispatchStarted(run, { instance: 'instance-a', nodeId: 'snapshot',
    ref: run.attempt.activityRef });
  assert.equal(run.eventEligibilityCursor, 1);
  assert.equal(run.attempt.eventEligibilityCursor, 1);
  assert.equal(run.attempt.status, 'running');
});

test('a failed triggered run is recorded in a way the database can store', async () => {
  const { createRowStore } = await import('../../apps/daemon/src/adapters/persistence/row-store.mjs');
  const rows = new Map();
  const store = await createRowStore({
    load: async () => [...rows.values()],
    commit: async (changed, removed) => {
      for (const row of removed) rows.delete(`${row.bucket}:${row.key}`);
      for (const row of changed) rows.set(`${row.bucket}:${row.key}`, row);
    },
    close: async () => {},
  }, { automationFailures: [] });
  const workflows = createWorkflows({ state: store.data, save: () => store.save(),
    defaultWorkflow: { id: 'review', version: 1, name: 'Review', nodes: [], edges: [] },
    normalize: normalizeWorkflow, validateBindings: () => {}, effects: {}, requestStop: async () => {},
    automations: { snapshot: () => [], validate: () => {} }, eventDescriptors: [event, scheduleEvent],
    engine: { async start() {} }, now: () => '2026-01-01T00:00:00.000Z' });
  for (const key of ['first', 'second']) {
    store.data.automationDecisionLedger[key] = { status: 'started', workflowId: 'review', workflowVersion: 1, ticketId: 7 };
    assert.equal(await workflows.failLegacyDecision(key, new Error('Agent crashed')), true);
  }
  assert.deepEqual(store.data.automationFailures.map(value => value.triggerKey), ['first', 'second']);
});

test('queued decisions start in order by themselves once a slot frees, and skip cards that moved on', async () => {
  const f = fixture();
  f.rule.concurrency = { policy: 'queue', maxActiveRuns: 1 };
  f.state.tickets = [{ id: 7, status: 'Ready' }, { id: 8, status: 'Ready' }];
  async function accept(id, payload = {}) {
    const accepted = await f.workflows.acceptEvent({ descriptor: { id: event.id, revision: 1 },
      source: { id: 'inventory.source-a', eventId: id }, organizationId: 'org-a', projectId: 'project-a',
      payload: { requestId: id, ...payload }, correlation: { key: 'requestId', value: id } });
    return Object.entries(f.state.automationDecisionLedger).find(([, value]) => value.eventId === accepted.event.id);
  }
  const [firstKey] = await accept('first');
  const first = await f.workflows.ensureRunForDecision(firstKey);
  const [, moved] = await accept('moved');
  const [, waiting] = await accept('waiting');
  Object.assign(moved, { ticketId: 7, sourceEvent: { ...moved.sourceEvent, payload: { status: 'Ready' } } });
  Object.assign(waiting, { ticketId: 8, sourceEvent: { ...waiting.sourceEvent, payload: { status: 'Ready' } } });
  assert.equal(moved.status, 'held');
  assert.equal(waiting.status, 'held');
  assert.equal(await f.workflows.releaseHeldDecisions(), false, 'nothing starts while the slot is taken');
  f.state.tickets[0].status = 'Done';
  f.state.workflowRuns[first.id].flow.status = 'completed';
  await f.workflows.releaseHeldDecisions();
  assert.equal(moved.status, 'conflict', 'a card that moved on is not started');
  assert.equal(waiting.status, 'reserved');
  assert.deepEqual(f.workflows.pendingEventDecisions().map(row => row.runId), [waiting.runId]);
});

test('a schedule that runs one at a time lets firings pass while its run is still going', async () => {
  let current = '2026-01-01T00:00:30.000Z';
  const f = fixture({ now: () => current });
  const schedule = await f.workflows.saveSchedule({
    id: 'discovery', revision: 0, name: 'Discovery', organizationId: 'org-a', projectId: 'project-a',
    workflowId: 'inventory-review', workflowVersion: 1, principal: { kind: 'user', userId: 'operator-a' },
    schedule: { kind: 'interval', everySeconds: 60, anchorAt: '2026-01-01T00:00:00.000Z' },
    missedFirePolicy: 'coalesce_once', enabled: true, skipWhileRunning: true,
  });
  assert.equal(schedule.skipWhileRunning, true);
  current = '2026-01-01T00:01:05.000Z';
  await f.workflows.processDueSchedules(current);
  const [decision] = f.workflows.pendingEventDecisions();
  const run = await f.workflows.ensureRunForDecision(decision.triggerKey);
  current = '2026-01-01T00:02:30.000Z';
  await f.workflows.processDueSchedules(current);
  assert.ok(Object.values(f.state.workflowScheduleFirings).some(fire => fire.status === 'skipped' &&
    /still going/.test(fire.message ?? '')), 'a firing during the run is skipped');
  assert.equal(f.workflows.pendingEventDecisions().length, 0);
  f.state.workflowRuns[run.id].flow.status = 'interrupted';
  current = '2026-01-01T00:03:30.000Z';
  await f.workflows.processDueSchedules(current);
  assert.equal(f.workflows.pendingEventDecisions().length, 1, 'a run a restart interrupted does not hold the schedule');
});
