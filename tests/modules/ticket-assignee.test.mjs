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
const luke = { kind: 'user', userId: 'luke' };

function fixture() {
  const state = {
    projects: [{ id: 'alpha', name: 'Alpha', description: '', revision: 1, placement: { mode: 'none' } }],
    tickets: [
      { id: 1, projectId: 'alpha', title: 'One', description: '', status: 'Backlog', label: 'Core', agent: 'Agility', priority: 'Medium', revision: 1 },
      { id: 2, projectId: 'alpha', title: 'Two', description: '', status: 'Backlog', label: 'Core', agent: 'Unassigned', priority: 'Low', revision: 1 },
    ],
    sessions: {},
  };
  const members = new Set(['luke', 'sam']);
  const work = createWork({ state, save: async () => {}, execution, isProjectMember: async (_project, id) => members.has(id) });
  const update = (patch, principal = luke) =>
    work.command({ action: 'updateTicket', taskId: 1, revision: state.tickets[0].revision, patch }, { principal });
  return { state, work, update };
}

test('existing agent labels become agent assignees, once', () => {
  const { state } = fixture();
  assert.deepEqual(state.tickets.map((ticket) => ticket.assignee), [{ kind: 'agent', name: 'Agility' }, null]);
});

test('a person or an agent can be assigned, and the agent label follows', async () => {
  const { state, update } = fixture();
  await update({ assignee: { kind: 'user', id: 'sam' } });
  assert.deepEqual(state.tickets[0].assignee, { kind: 'user', id: 'sam' });
  assert.equal(state.tickets[0].agent, 'Unassigned');
  await update({ assignee: { kind: 'agent', name: 'Codex' } });
  assert.equal(state.tickets[0].agent, 'Codex');
  await update({ assignee: null });
  assert.equal(state.tickets[0].assignee, null);
  await assert.rejects(update({ assignee: { kind: 'user', id: 'stranger' } }), /project member or an agent/);
  await assert.rejects(update({ assignee: { kind: 'agent', name: ' ' } }), /agent name/);
});

test('writing the agent label still assigns, but resending it unchanged keeps a person', async () => {
  const { state, update } = fixture();
  await update({ agent: 'Pi' });
  assert.deepEqual(state.tickets[0].assignee, { kind: 'agent', name: 'Pi' });
  await update({ assignee: { kind: 'user', id: 'luke' } });
  await update({ agent: 'Unassigned', priority: 'High' });
  assert.deepEqual(state.tickets[0].assignee, { kind: 'user', id: 'luke' }, 'an unchanged agent label is not a reassignment');
  await update({ agent: 'Claude Code' });
  assert.deepEqual(state.tickets[0].assignee, { kind: 'agent', name: 'Claude Code' });
});

test('a reviewer must be a member, and handoffs are recorded as activity', async () => {
  const { state, work, update } = fixture();
  await update({ reviewerId: 'sam' });
  assert.equal(state.tickets[0].reviewerId, 'sam');
  await assert.rejects(update({ reviewerId: 'stranger' }), /reviewer must be a project member/);
  await update({ assignee: { kind: 'user', id: 'luke' } });
  await update({ reviewerId: null });
  assert.equal(state.tickets[0].reviewerId, undefined);
  assert.deepEqual(
    work.activity.entries(1).map((entry) => [entry.data.field, entry.data.from, entry.data.to]),
    [
      ['reviewerId', '', 'sam'],
      ['assignee', 'agent:Agility', 'user:luke'],
      ['reviewerId', 'sam', ''],
    ],
  );
});

test('the creator is the reporter', async () => {
  const { state, work } = fixture();
  const created = await work.command(
    { action: 'createTicket', projectId: 'alpha', requestId: 'r-1', title: 'Three', agent: 'Unassigned', priority: 'Medium' },
    { principal: luke },
  );
  assert.equal(state.tickets.find((ticket) => ticket.id === created.id).reporterId, 'luke');
  assert.equal(work.snapshot({}).tickets.find((ticket) => ticket.id === created.id).assignee, null);
});

test('boards can list the people assigned to tickets, once per project', async () => {
  const { state, work, update } = fixture();
  await update({ assignee: { kind: 'user', id: 'sam' } });
  state.tickets[1].assignee = { kind: 'user', id: 'sam' };
  assert.deepEqual(work.catalog.assignedUsers(), [{ projectId: 'alpha', userId: 'sam' }]);
});
