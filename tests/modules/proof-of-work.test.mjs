import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startProof, planProof, applyProof, confirmAsk, ticketAsks } from '../../apps/daemon/src/modules/workflows/index.mjs';

const ticket = `The redirect drops the query string.

## Acceptance criteria
- People land back on the page they were on, filters included
- [ ] Links to other sites send people home
1. Old ?next= bookmarks still work

## Notes
- not an ask`;

const checks = [
  { command: 'npm test', code: 1, output: 'old', at: 't1' },
  { command: 'npm test', code: 0, output: '214 passed', at: 't2' },
  { command: 'node try-links.mjs', code: 0, output: '//evil.com -> /', at: 't3' },
  { command: 'npm run lint', code: 0, output: '', concurrent: true, at: 't4' },
];

test('asks come from the acceptance criteria, then checkboxes', () => {
  assert.deepEqual(ticketAsks(ticket), [
    'People land back on the page they were on, filters included',
    'Links to other sites send people home',
    'Old ?next= bookmarks still work',
  ]);
  assert.deepEqual(ticketAsks('Fix it.\n- [x] One\n- two\n- [ ] Three'), ['One', 'Three']);
  assert.equal(startProof({ description: 'Fix it.', brief: '# Acceptance criteria\n- From the brief' }).source, 'brief');
  const blank = startProof({ description: 'Fix it.' });
  assert.equal(blank.source, 'agent');
  assert.deepEqual(blank.asks, []);
});

test('a proven ask needs evidence Convoy recorded', () => {
  const proof = startProof({ description: ticket });
  assert.throws(() => planProof(proof, { ask: 1, status: 'proven' }, { checks }), /on your word/);
  assert.throws(() => planProof(proof, { ask: 1, status: 'proven', evidence: [{ kind: 'command', command: 'npm ci' }] }, { checks }), /no record/);
  assert.throws(() => planProof(proof, { ask: 1, status: 'proven', evidence: [{ kind: 'command', command: 'npm run lint' }] }, { checks }), /other work/);
  const table = { kind: 'table', command: 'node try-links.mjs', columns: ['Link', 'Went to'], rows: [{ cells: ['//evil.com', '/'], ok: true }] };
  assert.throws(() => planProof(proof, { ask: 2, status: 'proven', evidence: [table] }, { checks }), /on your word/);

  const plan = planProof(proof, { ask: 1, status: 'proven', evidence: [{ kind: 'command', command: 'npm test' }, table], lines: { path: 'a.ts', from: 3, to: 5 } }, { checks });
  assert.equal(plan.ask.evidence[0].output, '214 passed');
  assert.equal(plan.ask.evidence[0].code, 0);
  assert.deepEqual(applyProof(proof, plan, { digest: 'd1', at: 'now' }), { ask: 1, status: 'proven', proven: 1, of: 3 });
  assert.equal(proof.asks[0].digest, 'd1');
  assert.deepEqual(proof.asks[0].lines, { path: 'a.ts', from: 3, to: 5 });
});

test('asks that are not proven say why, and the ticket’s asks keep their words', () => {
  const proof = startProof({ description: ticket });
  assert.throws(() => planProof(proof, { ask: 3, status: 'not_proven' }, { checks }), /note/);
  assert.throws(() => planProof(proof, { ask: 4, status: 'not_proven', note: 'x' }, { checks }), /There are 3 asks/);
  assert.throws(() => planProof(proof, { ask: 1, askText: 'Other', status: 'not_proven', note: 'x' }, { checks }), /Don’t reword/);
  const agent = startProof({});
  const plan = planProof(agent, { ask: 1, askText: 'Works', status: 'not_proven', note: 'No browser' }, { checks });
  applyProof(agent, plan, { at: 'now' });
  assert.equal(agent.asks[0].text, 'Works');
});

test('files say where to look, and people can mark an unproven ask checked', () => {
  const proof = startProof({ description: ticket });
  const files = planProof(proof, { files: [{ path: 'src/a.ts', attention: 'read_closely', reason: 'auth' }] });
  assert.deepEqual(applyProof(proof, files, { at: 'now' }), { files: 1 });
  assert.throws(() => planProof(proof, { files: [{ path: 'a', attention: 'ignore', reason: 'x' }] }), /attention/);
  confirmAsk(proof, 2, { actor: 'local', at: 'now' });
  assert.deepEqual(proof.asks[1].checkedBy, { userId: 'local', at: 'now' });
  assert.throws(() => confirmAsk(proof, 9, { actor: 'local', at: 'now' }), /doesn’t exist/);
});

test('no arguments lists the asks', () => {
  const proof = startProof({ description: ticket });
  assert.deepEqual(applyProof(proof, planProof(proof, {}), { at: 'now' }), { source: 'ticket', of: 3 });
});

test('a second model challenges a proven ask with its own evidence, and a broken ask fails', () => {
  const proof = startProof({ description: ticket });
  applyProof(proof, planProof(proof, { ask: 2, status: 'proven', evidence: [{ kind: 'command', command: 'npm test' }] }, { checks }), { digest: 'd1', at: 't' });
  assert.throws(() => planProof(proof, { ask: 1, challenge: { held: true, tried: 'x' }, evidence: [{ kind: 'command', command: 'npm test' }] }, { checks }), /Only a proven ask/);
  assert.throws(() => planProof(proof, { ask: 2, challenge: { held: true, tried: 'odd links' } }, { checks }), /needs a screen or a command/);
  assert.throws(() => planProof(proof, { ask: 2, challenge: { tried: 'odd links' }, evidence: [{ kind: 'command', command: 'npm test' }] }, { checks }), /challenge.held/);

  const held = planProof(proof, { ask: 2, challenge: { held: true, tried: 'six odd links' }, evidence: [{ kind: 'command', command: 'node try-links.mjs' }] }, { checks });
  assert.deepEqual(applyProof(proof, held, { digest: 'd1', at: 't2', model: 'second-model' }), { ask: 2, held: true, status: 'proven' });
  assert.equal(proof.asks[1].challenges[0].model, 'second-model');
  assert.equal(proof.asks[1].challenges[0].evidence[0].output, '//evil.com -> /');

  const broke = planProof(proof, { ask: 2, challenge: { held: false, tried: 'an encoded //evil.com' }, evidence: [{ kind: 'command', command: 'node try-links.mjs' }] }, { checks });
  applyProof(proof, broke, { at: 't3' });
  assert.equal(proof.asks[1].status, 'failed');
  assert.equal(proof.asks[1].note, 'The second model broke this: an encoded //evil.com');
  assert.equal(proof.asks[1].challenges.length, 2);
});
