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
const sam = { kind: 'user', userId: 'sam' };

function fixture() {
  const state = {
    projects: [{ id: 'alpha', name: 'Alpha', description: '', revision: 1, placement: { mode: 'none' } }],
    tickets: [
      { id: 1, projectId: 'alpha', title: 'One', description: '', status: 'Backlog', label: 'Core', agent: 'Unassigned', priority: 'Medium', revision: 1 },
      { id: 2, projectId: 'alpha', title: 'Two', description: '', status: 'Backlog', label: 'Core', agent: 'Unassigned', priority: 'Low', revision: 1 },
    ],
    sessions: {},
  };
  const work = createWork({ state, save: async () => {}, execution });
  const kinds = (id) => work.activity.entries(id).map((entry) => entry.kind);
  return { state, work, kinds };
}

test('a comment is recorded once per request and only its author can change it', async () => {
  const { work } = fixture();
  const add = { action: 'addTicketComment', ticketId: 1, body: ' Looks good ', requestId: 'r1' };
  const first = await work.command(add, { principal: luke });
  const retried = await work.command(add, { principal: luke });
  assert.equal(retried.id, first.id);
  assert.deepEqual(first.actor, { kind: 'user', id: 'luke' });
  assert.equal(first.data.body, 'Looks good');
  await assert.rejects(work.command({ ...add, ticketId: 2 }, { principal: luke }), /different comment/);
  await assert.rejects(
    work.command({ action: 'editTicketComment', entryId: first.id, body: 'Mine now' }, { principal: sam }),
    /Only the author/,
  );
  const edited = await work.command({ action: 'editTicketComment', entryId: first.id, body: 'Ship it' }, { principal: luke });
  assert.equal(edited.data.body, 'Ship it');
  assert.ok(edited.data.editedAt);
  const deleted = await work.command({ action: 'deleteTicketComment', entryId: first.id }, { principal: luke });
  assert.equal(deleted.data.deleted, true);
  assert.equal(deleted.data.body, undefined);
  assert.equal(work.activity.entries(1).length, 1, 'a deleted comment keeps its place');
  await assert.rejects(work.command({ action: 'addTicketComment', ticketId: 1, body: '   ', requestId: 'r2' }, { principal: luke }), /1 to 20000/);
});

test('field changes, moves and links are recorded from the commands that make them', async () => {
  const { work, kinds, state } = fixture();
  await work.command({ action: 'updateTicket', taskId: 1, revision: 1, patch: { title: 'One, renamed', priority: 'High' } }, { principal: luke });
  const [title, priority] = work.activity.entries(1);
  assert.deepEqual(title.data, { field: 'title' });
  assert.deepEqual(priority.data, { field: 'priority', from: 'Medium', to: 'High' });
  const board = state.boards[0];
  const target = board.columns.at(-1);
  await work.command({ action: 'setBoardPlacement', boardId: board.id, ticketId: 2, revision: state.tickets[1].revision, placement: { columnId: target.id } }, { principal: sam });
  const moved = work.activity.entries(2).at(-1);
  assert.equal(moved.kind, 'moved');
  assert.equal(moved.data.to, target.name);
  assert.deepEqual(moved.actor, { kind: 'user', id: 'sam' });
  const relation = await work.command({ action: 'linkTickets', sourceTicketId: 1, sourceRevision: state.tickets[0].revision, targetTicketId: 2, targetRevision: state.tickets[1].revision }, { principal: luke });
  await work.command({ action: 'unlinkTickets', relationId: relation.id, sourceRevision: state.tickets[0].revision }, { principal: luke });
  assert.deepEqual(kinds(1), ['fieldChanged', 'fieldChanged', 'relationChanged', 'relationChanged']);
  assert.deepEqual(work.activity.entries(1).slice(-2).map((entry) => entry.data.change), ['linked', 'unlinked']);
  assert.deepEqual(work.activity.entries(1).map((entry) => entry.sequence), [1, 2, 3, 4]);
});

test('a new ticket starts its log, and activity is only in that ticket\'s detail snapshot', async () => {
  const { work, kinds } = fixture();
  const created = await work.command({ action: 'createTicket', projectId: 'alpha', requestId: 'new-1', title: 'Three', description: '', status: 'Backlog', label: 'Core', agent: 'Unassigned', priority: 'Medium' }, { principal: luke });
  assert.deepEqual(kinds(created.id), ['created']);
  assert.equal(work.snapshot({}).ticketActivity, undefined);
  assert.equal(work.snapshot({ id: undefined, scope: { projectIds: ['alpha'] } }).ticketActivity, undefined);
  assert.equal(work.snapshot({ id: String(created.id), scope: { projectIds: ['alpha'] } }).ticketActivity.length, 1);
  assert.equal(work.snapshot({ id: String(created.id), scope: { projectIds: ['beta'] } }).ticketActivity, undefined);
  assert.equal(work.snapshot({ id: String(created.id) }).ticketActivity[0].requestId, undefined);
});

test('older activity reads in pages before a sequence', async () => {
  const { work } = fixture();
  for (let index = 0; index < 205; index++)
    await work.command({ action: 'addTicketComment', ticketId: 1, body: `Note ${index}`, requestId: `n${index}` }, { principal: luke });
  const latest = work.snapshot({ id: '1' }).ticketActivity;
  assert.equal(latest.length, 200);
  assert.equal(latest[0].sequence, 6);
  const older = await work.command({ action: 'readTicketActivity', ticketId: 1, beforeSequence: 6 }, { principal: luke });
  assert.deepEqual(older.entries.map((entry) => entry.sequence), [1, 2, 3, 4, 5]);
  assert.equal(older.entries[0].requestId, undefined);
  await assert.rejects(work.command({ action: 'readTicketActivity', ticketId: 1, beforeSequence: 0 }, { principal: luke }), /older activity/);
});
