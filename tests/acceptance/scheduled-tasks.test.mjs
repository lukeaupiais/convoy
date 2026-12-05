import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { nextRun } from '../../apps/daemon/src/modules/conversations/index.mjs';

const until = async (read) => {
  for (let attempt = 0; attempt < 300; attempt++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out');
};

test('schedules land on the wall-clock time in their time zone', () => {
  const at = (iso) => Date.parse(iso);
  const iso = (ms) => new Date(ms).toISOString();
  const london = { time: '08:00', timeZone: 'Europe/London' };
  // Friday 5 Dec 2026, 09:00 London: the next weekday run is Monday.
  assert.equal(iso(nextRun({ ...london, repeat: 'weekdays' }, at('2026-12-05T09:00:00Z'))), '2026-12-07T08:00:00.000Z');
  assert.equal(iso(nextRun({ ...london, repeat: 'daily' }, at('2026-12-05T07:59:00Z'))), '2026-12-05T08:00:00.000Z');
  assert.equal(iso(nextRun({ ...london, repeat: 'weekly', day: 3 }, at('2026-12-05T09:00:00Z'))), '2026-12-09T08:00:00.000Z');
  // Summer time: 08:00 London is 07:00 UTC.
  assert.equal(iso(nextRun({ ...london, repeat: 'daily' }, at('2026-07-01T00:00:00Z'))), '2026-07-01T07:00:00.000Z');
  assert.equal(iso(nextRun({ repeat: 'hourly', time: '00:15', timeZone: 'Asia/Kolkata' }, at('2026-12-05T10:00:00Z'))), '2026-12-05T10:45:00.000Z');
  assert.equal(iso(nextRun({ repeat: 'daily', time: '08:00', timeZone: 'America/Sao_Paulo' }, at('2026-12-05T12:00:00Z'))), '2026-12-06T11:00:00.000Z');
});

test('a scheduled task starts a chat with its prompt when due, once after a gap, and on Run now', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-scheduled-'));
  let clock = Date.parse('2026-12-05T07:00:00Z');
  const prompts = [];
  const runtime = await createRuntime({
    directory,
    clock: () => clock,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* (input) {
      prompts.push(JSON.stringify(input.prompt));
      yield { type: 'result', message: { role: 'assistant', content: [{ type: 'text', text: 'Found 2 new errors.\nDetails…' }], stopReason: 'stop', timestamp: Date.now() } };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) => runtime.command({ action, client: 'schedule-test', ...input });
  const tasks = async () => (await runtime.snapshot()).scheduledTasks;

  const saved = await command('saveScheduledTask', {
    projectId: 'agent-platform',
    task: { name: 'Triage errors', prompt: 'Triage new errors', model: 'test', schedule: { repeat: 'daily', time: '08:00', timeZone: 'UTC' } },
  });
  assert.equal(saved.nextRunAt, '2026-12-05T08:00:00.000Z');
  await runtime.tickScheduledTasks();
  assert.equal((await tasks())[0].runs.length, 0);

  // Convoy was off for three days: the task runs once, then waits for tomorrow.
  clock = Date.parse('2026-12-08T09:00:00Z');
  await runtime.tickScheduledTasks();
  await runtime.tickScheduledTasks();
  let [task] = await tasks();
  assert.equal(task.runs.length, 1);
  assert.equal(task.nextRunAt, '2026-12-09T08:00:00.000Z');
  const [run] = task.runs;
  assert.equal(run.trigger, 'schedule');
  assert.equal(run.error, undefined);
  await until(async () => (await tasks())[0].runs[0].summary === 'Found 2 new errors.');
  assert.match(prompts.at(-1), /Triage new errors/);
  const chat = (await runtime.snapshot()).conversations.find((c) => c.id === run.conversationId);
  assert.equal(chat.title, 'Triage errors');
  assert.equal(chat.scheduledTaskId, task.id);

  await command('runScheduledTask', { projectId: 'agent-platform', id: task.id });
  await until(async () => (await tasks())[0].runs[0].conversationId);
  [task] = await tasks();
  assert.deepEqual(task.runs.map((r) => r.trigger), ['manual', 'schedule']);

  await command('saveScheduledTask', { projectId: 'agent-platform', revision: task.revision, task: { id: task.id, name: task.name, prompt: task.prompt, model: 'test', schedule: task.schedule, enabled: false } });
  clock = Date.parse('2026-12-10T09:00:00Z');
  await runtime.tickScheduledTasks();
  [task] = await tasks();
  assert.equal(task.nextRunAt, null);
  assert.equal(task.runs.length, 2);

  await assert.rejects(command('saveScheduledTask', { projectId: 'agent-platform', task: { name: 'x', prompt: 'y', model: 'test', schedule: { repeat: 'weekly', time: '08:00', timeZone: 'UTC' } } }), /day of the week/);
  await command('deleteScheduledTask', { projectId: 'agent-platform', id: task.id });
  assert.deepEqual(await tasks(), []);
});

test('a run that cannot start is kept in the history with its reason', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-scheduled-fail-'));
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* () {},
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) => runtime.command({ action, client: 'schedule-test', ...input });
  const task = await command('saveScheduledTask', {
    projectId: 'agent-platform',
    task: { name: 'Gone model', prompt: 'Hi', model: 'missing-model', schedule: { repeat: 'hourly', time: '00:00', timeZone: 'UTC' } },
  });
  await command('runScheduledTask', { projectId: 'agent-platform', id: task.id });
  const run = await until(async () => (await runtime.snapshot()).scheduledTasks[0].runs.find((r) => r.error));
  assert.match(run.error, /model/i);
});
