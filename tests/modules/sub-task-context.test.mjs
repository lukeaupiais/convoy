import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWork } from '../../apps/daemon/src/modules/work/work.mjs';
import { builtinActivityDescriptors } from '../../apps/daemon/src/modules/workflows/activity-catalog.mjs';
import { conversationTools } from '../../apps/daemon/src/modules/library/tool-registry.mjs';

const execution = {
  legacyTicketSeeds: () => [], reservedTicketIds: () => [], migratedStatus: () => undefined,
  assertEditable: () => {}, isBusy: () => false, syncTicket: () => {}, projection: () => ({ workflow: null }),
};
const base = { description: '', label: 'Core', agent: 'Unassigned', priority: 'Medium', revision: 1 };

test('an agent sees where its ticket sits: the parent and the direct sub-tasks', async () => {
  const state = {
    projects: [{ id: 'alpha', name: 'Alpha', description: '', revision: 1, placement: { mode: 'none' } }],
    tickets: [
      { id: 1, projectId: 'alpha', title: 'Checkout', status: 'In progress', ...base },
      { id: 2, projectId: 'alpha', title: 'Address form', status: 'Ready', parentId: 1, ...base },
    ],
    sessions: {},
  };
  const work = createWork({ state, save: async () => {}, execution });
  await work.command({ action: 'createTicket', requestId: 'sub-a', projectId: 'alpha', title: 'Postcode', parentId: 2 });
  assert.deepEqual(work.catalog.ticketContext(2).parent, { id: 1, title: 'Checkout', status: 'In progress' });
  assert.deepEqual(work.catalog.ticketContext(2).subTasks, [{ id: 3, title: 'Postcode', status: 'Backlog' }]);
  assert.equal(work.catalog.ticketContext(1).parent, null);
});

test('workflows and agents can create a ticket as a sub-task', () => {
  const create = builtinActivityDescriptors.find((value) => value.ref.id === 'work.create-ticket');
  assert.equal(create.inputSchema.properties.parentId.type, 'integer');
  const tool = conversationTools.find((value) => value.name === 'create_ticket');
  assert.equal(tool.parameters.properties.parentId.type, 'integer');
  assert.equal(tool.parameters.required.includes('parentId'), false);
});
