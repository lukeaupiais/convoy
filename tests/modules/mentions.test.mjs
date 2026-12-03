import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWork } from '../../apps/daemon/src/modules/work/work.mjs';
import { mentionedUserIds } from '../../apps/daemon/src/modules/work/mentions.mjs';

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
const kim = { kind: 'user', userId: 'kim' };
const members = new Set(['luke', 'kim', 'sam']);

function fixture() {
  const state = {
    projects: [{ id: 'alpha', name: 'Alpha', description: '', revision: 1, placement: { mode: 'none' } }],
    tickets: [
      { id: 16, projectId: 'alpha', title: 'Fix login', description: '', status: 'Backlog', label: 'Core', agent: 'Unassigned', priority: 'Medium', revision: 1 },
    ],
    sessions: {},
  };
  const work = createWork({
    state,
    save: async () => {},
    execution,
    isProjectMember: async (_projectId, userId) => members.has(userId),
  });
  return { state, work };
}

const comment = (body, requestId = 'r1') => ({ action: 'addTicketComment', ticketId: 16, body, requestId });

test('mentions are read from the comment markup, once per person', () => {
  assert.deepEqual(
    mentionedUserIds('@[Luke](user:luke) and @[Sam](user:sam), again @[Luke A.](user:luke). Not @luke.'),
    ['luke', 'sam'],
  );
});

test('a comment mentions project members other than its author, each once', async () => {
  const { work } = fixture();
  await work.command(comment('@[Luke](user:luke) can you check? cc @[Kim](user:kim) @[Eve](user:eve)'), { principal: kim });
  const forLuke = work.snapshot({ principal: luke }).mentions;
  assert.equal(forLuke.length, 1);
  assert.deepEqual(forLuke[0].by, { kind: 'user', id: 'kim' });
  assert.equal(forLuke[0].ticketId, 16);
  assert.equal(forLuke[0].excerpt, '@Luke can you check? cc @Kim @Eve');
  assert.equal(work.snapshot({ principal: kim }).mentions.length, 0);
  assert.deepEqual(work.snapshot({}).mentions, []);
});

test('an edit adds new mentions and refreshes the text; a delete removes waiting ones', async () => {
  const { work } = fixture();
  const entry = await work.command(comment('@[Luke](user:luke) first'), { principal: kim });
  await work.command({ action: 'editTicketComment', entryId: entry.id, body: '@[Luke](user:luke) and @[Sam](user:sam) now' }, { principal: kim });
  assert.equal(work.snapshot({ principal: luke }).mentions[0].excerpt, '@Luke and @Sam now');
  assert.equal(work.snapshot({ principal: luke }).mentions.length, 1);
  assert.equal(work.snapshot({ principal: { kind: 'user', userId: 'sam' } }).mentions.length, 1);
  await work.command({ action: 'deleteTicketComment', entryId: entry.id }, { principal: kim });
  assert.equal(work.snapshot({ principal: luke }).mentions.length, 0);
});

test('only the person mentioned can mark a mention done', async () => {
  const { work, state } = fixture();
  await work.command(comment('@[Luke](user:luke) please look'), { principal: kim });
  const [mention] = work.snapshot({ principal: luke }).mentions;
  await assert.rejects(work.command({ action: 'dismissMention', id: mention.id }, { principal: kim }), /Mention not found/);
  const done = await work.command({ action: 'dismissMention', id: mention.id }, { principal: luke });
  assert.ok(done.doneAt);
  assert.equal(work.snapshot({ principal: luke }).mentions.length, 0);
  assert.equal(state.mentions.length, 1);
});

test('whoever wrote a mention is named without an open ticket, so the Inbox can say who', async () => {
  const { work } = fixture();
  await work.command(comment('@[Luke](user:luke) please look'), { principal: kim });
  assert.deepEqual(work.catalog.namedUsers(), [{ projectId: 'alpha', userId: 'kim' }]);
});
