import assert from 'node:assert/strict';
import test from 'node:test';
import { guardAiApp } from '../../apps/daemon/src/http/ai-app-guard.mjs';

test("AI apps see and change only what each project's organization allows", async () => {
  const calls = [];
  const api = {
    snapshot: async () => ({
      currentUser: { id: 'u1' },
      projects: [{ id: 'open' }, { id: 'readonly' }, { id: 'closed' }],
      tickets: [
        { id: 1, projectId: 'open' },
        { id: 2, projectId: 'readonly' },
        { id: 3, projectId: 'closed' },
      ],
      users: [{ id: 'u1' }],
    }),
    command: async (action, input) => {
      calls.push(action);
      return action === 'getWorkflowRun' ? { id: input.workflowRunId, projectId: 'closed' } : {};
    },
    session: async (id) => ({ id, projectId: 'readonly' }),
  };
  const guarded = guardAiApp(
    api,
    new Map([
      ['open', 'write'],
      ['readonly', 'read'],
    ]),
  );
  const state = await guarded.snapshot();
  assert.deepEqual(
    state.projects.map((project) => project.id),
    ['open', 'readonly'],
  );
  assert.deepEqual(
    state.tickets.map((ticket) => ticket.id),
    [1, 2],
  );
  assert.deepEqual(state.users, [{ id: 'u1' }]);

  await guarded.command('updateTicket', { ticketId: 1 });
  await guarded.command('readTicketActivity', { ticketId: 2 });
  await assert.rejects(() => guarded.command('updateTicket', { ticketId: 2 }), /only read/);
  await assert.rejects(
    () => guarded.command('readTicketActivity', { ticketId: 3 }),
    /does not let/,
  );
  await assert.rejects(
    () => guarded.command('createTicket', { projectId: 'closed' }),
    /does not let/,
  );
  await assert.rejects(() => guarded.command('deleteEverything', {}), /does not let/);
  await assert.rejects(
    () => guarded.command('getWorkflowRun', { workflowRunId: 'r1' }),
    /does not let/,
  );
  assert.equal((await guarded.session('s1')).projectId, 'readonly');
  assert.deepEqual(calls, ['updateTicket', 'readTicketActivity', 'getWorkflowRun']);
});
