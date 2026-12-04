import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWork } from '../../apps/daemon/src/modules/work/work.mjs';

const execution = {
  legacyTicketSeeds: () => [],
  reservedTicketIds: () => [],
  migratedStatus: () => undefined,
  assertEditable: () => {},
  isBusy: () => false,
  syncTicket: () => {},
  projection: () => ({ workflow: null }),
};
const base = { description: '', label: 'Core', agent: 'Unassigned', priority: 'Medium', revision: 1 };

function fixture() {
  const state = {
    projects: [
      { id: 'alpha', name: 'Alpha', description: '', revision: 1, placement: { mode: 'none' } },
      { id: 'beta', name: 'Beta', description: '', revision: 1, placement: { mode: 'none' } },
    ],
    tickets: [
      { id: 1, projectId: 'alpha', title: 'Invoices', status: 'Backlog', workType: 'epic', ...base },
      { id: 2, projectId: 'alpha', title: 'PDF', status: 'Done', ...base },
      { id: 3, projectId: 'alpha', title: 'Emails', status: 'In progress', ...base },
      { id: 4, projectId: 'beta', title: 'Elsewhere', status: 'Backlog', workType: 'epic', ...base },
    ],
    sessions: {},
  };
  const work = createWork({ state, save: async () => {}, execution, today: () => '2026-12-01' });
  return { state, work };
}
const plan = (work, state, id, patch) =>
  work.command({ action: 'updateTicket', taskId: id, revision: state.tickets.find((t) => t.id === id).revision, patch });

test('new sprints are numbered and follow on from the last one, two weeks long', async () => {
  const { work } = fixture();
  const first = await work.command({ action: 'saveSprint', projectId: 'alpha' });
  assert.deepEqual([first.name, first.startDate, first.endDate, first.state], ['Sprint 1', '2026-12-01', '2026-12-14', 'planned']);
  const second = await work.command({ action: 'saveSprint', projectId: 'alpha', goal: ' Pay by invoice ' });
  assert.deepEqual([second.name, second.startDate, second.endDate, second.goal], ['Sprint 2', '2026-12-15', '2026-12-28', 'Pay by invoice']);
  await assert.rejects(work.command({ action: 'saveSprint', id: second.id, endDate: '2026-12-01' }), /end after it starts/);
  assert.equal(work.snapshot({ scope: { projectIds: ['beta'] } }).sprints.length, 0);
  assert.equal(work.snapshot({ scope: { projectIds: ['alpha'] } }).sprints.length, 2);
});

test('one sprint runs at a time, and completing it moves only open tickets', async () => {
  const { state, work } = fixture();
  const one = await work.command({ action: 'saveSprint', projectId: 'alpha' });
  const two = await work.command({ action: 'saveSprint', projectId: 'alpha' });
  await plan(work, state, 2, { sprintId: one.id });
  await plan(work, state, 3, { sprintId: one.id });
  await work.command({ action: 'startSprint', id: one.id });
  await assert.rejects(work.command({ action: 'startSprint', id: two.id }), /Complete the active sprint first/);
  const done = await work.command({ action: 'completeSprint', id: one.id, moveTo: two.id });
  assert.equal(done.moved, 1);
  assert.equal(done.sprint.state, 'closed');
  assert.equal(state.tickets[1].sprintId, one.id);
  assert.equal(state.tickets[2].sprintId, two.id);
  await assert.rejects(plan(work, state, 3, { sprintId: one.id }), /This sprint is complete/);
  await work.command({ action: 'startSprint', id: two.id });
  await work.command({ action: 'completeSprint', id: two.id, moveTo: null });
  assert.equal(state.tickets[2].sprintId, undefined);
});

test('deleting a sprint returns its tickets to the backlog', async () => {
  const { state, work } = fixture();
  const one = await work.command({ action: 'saveSprint', projectId: 'alpha' });
  await plan(work, state, 3, { sprintId: one.id });
  await work.command({ action: 'deleteSprint', id: one.id });
  assert.equal(state.tickets[2].sprintId, undefined);
  assert.equal(state.sprints.length, 0);
});

test('tickets take an epic parent and roadmap dates, checked', async () => {
  const { state, work } = fixture();
  await plan(work, state, 3, { parentId: 1, startDate: '2026-12-02', dueDate: '2026-12-09', title: 'Send emails' });
  assert.deepEqual([state.tickets[2].parentId, state.tickets[2].startDate, state.tickets[2].dueDate, state.tickets[2].title], [1, '2026-12-02', '2026-12-09', 'Send emails']);
  await assert.rejects(plan(work, state, 3, { parentId: 4 }), /Parent must be a ticket in this project/);
  await assert.rejects(plan(work, state, 3, { parentId: 99 }), /Parent must be a ticket in this project/);
  await assert.rejects(plan(work, state, 1, { parentId: 1 }), /cannot have a parent/);
  await assert.rejects(plan(work, state, 3, { dueDate: '2026-12-01' }), /after the start date/);
  await assert.rejects(plan(work, state, 3, { dueDate: '12/09/2026' }), /must be a date/);
  await plan(work, state, 3, { parentId: null, dueDate: null });
  assert.equal(state.tickets[2].parentId, undefined);
  assert.equal(state.tickets[2].dueDate, undefined);
});

test('sub-tasks nest at any depth under any ticket, without loops', async () => {
  const { state, work } = fixture();
  await plan(work, state, 2, { parentId: 1 });
  await plan(work, state, 3, { parentId: 2 });
  assert.deepEqual([state.tickets[1].parentId, state.tickets[2].parentId], [1, 2]);
  await assert.rejects(plan(work, state, 2, { parentId: 3 }), /under itself or one of its sub-tasks/);
  await assert.rejects(plan(work, state, 3, { parentId: 3 }), /under itself/);
  const child = await work.command({ action: 'createTicket', requestId: 'sub-1', projectId: 'alpha', title: 'Bounce handling', parentId: 3 });
  assert.equal(state.tickets.find((t) => t.id === child.id).parentId, 3);
  assert.equal(child.workType, 'subtask');
  await assert.rejects(work.command({ action: 'createTicket', requestId: 'sub-2', projectId: 'alpha', title: 'X', parentId: 4 }), /Parent must be a ticket in this project/);
  await assert.rejects(work.command({ action: 'createTicket', requestId: 'sub-3', projectId: 'alpha', title: 'X', workType: 'epic', parentId: 1 }), /top-level ticket, like an epic, cannot have a parent/);
  assert.equal(state.tickets.some((t) => t.title === 'X'), false);
});

test('an epic is created by asking for that work type', async () => {
  const { work } = fixture();
  const epic = await work.command({ action: 'createTicket', requestId: 'epic-1', projectId: 'alpha', title: 'Teams', workType: 'epic' });
  assert.equal(epic.workType, 'epic');
  const task = await work.command({ action: 'createTicket', requestId: 'task-1', projectId: 'alpha', title: 'Invite', workType: 'story' });
  assert.equal(task.workType, 'story');
  await assert.rejects(work.command({ action: 'createTicket', requestId: 'odd-1', projectId: 'alpha', title: 'Odd', workType: 'saga' }), /project's work types/);
});
