import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/ticket-activity.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { activitySentence, activityActorName, relativeTime, shownInTimeline } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const names = { currentUserId: 'luke', userName: (id) => (id === 'sam' ? 'Sam' : undefined) };
const by = (id) => ({ kind: 'user', id });

test('the viewer reads as You, others by name, and automations as Convoy', () => {
  assert.equal(activityActorName(by('luke'), names), 'You');
  assert.equal(activityActorName(by('sam'), names), 'Sam');
  assert.equal(activityActorName(by('kai'), names), 'Unavailable person');
  assert.equal(activityActorName({ kind: 'agent', id: 'Codex' }, names), 'Codex');
  assert.equal(activityActorName({ kind: 'system' }, names), 'Convoy');
});

test('each entry reads as one plain sentence', () => {
  const sentence = (kind, data, actor = by('sam')) =>
    activitySentence({ kind, data, actor }, names);
  assert.equal(sentence('created', { origin: 'convoy' }), 'Sam created this ticket');
  assert.equal(
    sentence('moved', { from: 'Ready', to: 'In progress' }),
    'Sam moved this from Ready to In progress',
  );
  assert.equal(sentence('moved', { from: null, to: 'Done' }), 'Sam moved this to Done');
  assert.equal(sentence('fieldChanged', { field: 'title' }), 'Sam changed the title');
  assert.equal(
    sentence('fieldChanged', { field: 'priority', from: 'Low', to: 'High' }),
    'Sam changed the priority from Low to High',
  );
  assert.equal(sentence('relationChanged', { ticketId: 7, change: 'linked' }), 'Sam linked CVY-7');
  assert.equal(
    sentence('run', { workflow: 'Team delivery', state: 'failed' }, { kind: 'system' }),
    'Team delivery failed',
  );
});

test('runs show only when they started and how they ended', () => {
  const run = (state) => ({ kind: 'run', data: { workflow: 'Team delivery', state } });
  assert.deepEqual(
    ['started', 'running', 'waiting', 'finished', 'failed', 'cancelled'].filter((state) =>
      shownInTimeline(run(state)),
    ),
    ['started', 'finished', 'failed', 'cancelled'],
  );
  assert.equal(shownInTimeline({ kind: 'comment', data: {} }), true);
});

test('times read as now, minutes, hours or days', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  assert.equal(relativeTime('2026-11-28T11:59:40Z', now), 'now');
  assert.equal(relativeTime('2026-11-28T11:55:00Z', now), '5m');
  assert.equal(relativeTime('2026-11-28T09:00:00Z', now), '3h');
  assert.equal(relativeTime('2026-11-26T12:00:00Z', now), '2d');
});

test('assignee and reviewer changes read as handoffs', () => {
  const handoff = (field, from, to) =>
    activitySentence({ kind: 'fieldChanged', data: { field, from, to }, actor: by('luke') }, names);
  assert.equal(handoff('assignee', 'user:luke', 'agent:Agility'), 'You assigned this to Agility');
  assert.equal(handoff('assignee', 'agent:Agility', 'user:sam'), 'You assigned this to Sam');
  assert.equal(handoff('assignee', 'user:sam', ''), 'You unassigned Sam');
  assert.equal(handoff('reviewerId', '', 'sam'), 'You asked Sam to review');
  assert.equal(handoff('reviewerId', 'sam', ''), 'You removed the reviewer');
});

test('the viewer as the object of a handoff reads as you or yourself', () => {
  const handoff = (actor, field, to) =>
    activitySentence({ kind: 'fieldChanged', data: { field, to }, actor: by(actor) }, names);
  assert.equal(handoff('luke', 'assignee', 'user:luke'), 'You assigned this to yourself');
  assert.equal(handoff('sam', 'assignee', 'user:luke'), 'Sam assigned this to you');
  assert.equal(handoff('sam', 'reviewerId', 'luke'), 'Sam asked you to review');
});
