import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTicketRunActivity, ticketRunState } from '../../apps/daemon/src/control-plane/ticket-run-activity.mjs';

test('run states read in plain words', () => {
  assert.equal(ticketRunState(undefined), null);
  assert.equal(ticketRunState({ status: 'idle' }), null);
  assert.equal(ticketRunState({ status: 'running', flow: { status: 'running' } }), 'running');
  assert.equal(ticketRunState({ status: 'awaiting_review', flow: { status: 'running' } }), 'waiting');
  assert.equal(ticketRunState({ status: 'idle', flow: { status: 'waiting_gate' } }), 'waiting');
  assert.equal(ticketRunState({ status: 'failed', flow: { status: 'running' } }), 'failed');
  assert.equal(ticketRunState({ status: 'idle', flow: { status: 'completed' } }), 'finished');
  assert.equal(ticketRunState({ status: 'idle', flow: { status: 'cancelled' } }), 'cancelled');
});

test('existing runs set a baseline, and each later change is recorded once', () => {
  const session = { status: 'idle', workflow: { name: 'Team delivery' }, flow: { id: 'run-1', instance: 'a', status: 'waiting_gate' } };
  const quiet = { status: 'idle' };
  const state = { tickets: [{ id: 1 }, { id: 2 }] };
  const recorded = [];
  const sessions = { 1: session, 2: quiet };
  const runs = createTicketRunActivity({
    state,
    activity: { recordRun: (ticketId, data) => recorded.push([ticketId, data.state, data.workflow]) },
    sessionFor: (ticket) => sessions[ticket.id],
  });
  runs.observe();
  assert.deepEqual(recorded, [], 'no back-fill');
  session.flow.status = 'completed';
  runs.observe();
  runs.observe();
  assert.deepEqual(recorded, [[1, 'finished', 'Team delivery']]);
  sessions[2] = { status: 'running', workflow: { name: 'Bug fix' }, flow: { id: 'run-2', instance: 'a', status: 'running' } };
  runs.observe();
  sessions[2].status = 'awaiting_review';
  runs.observe();
  assert.deepEqual(recorded.slice(1), [[2, 'started', 'Bug fix'], [2, 'waiting', 'Bug fix']]);
});
