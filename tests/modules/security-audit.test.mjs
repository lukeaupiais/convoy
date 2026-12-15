import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSecurityAudit } from '../../apps/daemon/src/modules/audit/index.mjs';

function fixture() {
  let sequence = 0;
  const state = { securityAuditRecords: [] };
  const audit = createSecurityAudit({
    state,
    deploymentId: 'deployment_test',
    now: () => '2026-09-20T12:00:00.000Z',
    createId: () => `audit_${++sequence}`,
    save: async () => {},
  });
  return { state, audit };
}

test('audit records form an append-only digest chain and redact secret-shaped input', async () => {
  const { state, audit } = fixture();
  const first = await audit.record({
    organizationId: 'org_acme',
    actor: { kind: 'user', userId: 'user_1' },
    context: { teamId: 'team_platform', projectId: 'project_api' },
    action: 'provider.dispatch',
    resource: { kind: 'provider-grant', id: 'grant_1' },
    decision: 'allow',
    outcome: 'completed',
    revisions: {
      policyRevision: 'policy_7',
      routeRevision: 'route_4',
      providerGrantDigest: 'sha256:grant',
    },
    provider: {
      providerId: 'openai-compatible',
      connectionId: 'connection_1',
      modelOfferingId: 'offering_1',
      requestId: 'request_1',
      apiKey: 'sk-must-never-appear',
    },
    observations: {
      usage: { inputTokens: 12, outputTokens: 4, costUsd: 0.01 },
      authorization: 'Bearer must-never-appear',
      nested: { accessToken: 'must-never-appear' },
    },
    traceId: 'trace_1',
  });
  const second = await audit.record({
    organizationId: 'org_acme',
    actor: { kind: 'user', userId: 'user_1' },
    action: 'runner.dispatch',
    resource: { kind: 'assignment', id: 'assignment_1' },
    decision: 'allow',
    outcome: 'started',
  });

  const serialized = JSON.stringify(state.securityAuditRecords);
  assert.equal(serialized.includes('must-never-appear'), false);
  assert.equal(first.redaction.removedFields >= 3, true);
  assert.equal(second.previousDigest, first.digest);
  assert.match(first.digest, /^sha256:/);
  assert.match(second.digest, /^sha256:/);
  assert.equal(Object.isFrozen(first), true);
});

test('audit history is verified once at startup and then as it grows', async () => {
  const { state, audit } = fixture();
  const input = {
    organizationId: 'org_acme',
    actor: { kind: 'user', userId: 'user_1' },
    action: 'runner.dispatch',
    resource: { kind: 'assignment', id: 'assignment_1' },
    decision: 'allow',
    outcome: 'started',
  };
  await audit.record(input);
  await audit.record(input);
  audit.verify();

  // Tampered history is caught by the next process that loads it.
  const tampered = structuredClone(state.securityAuditRecords);
  tampered[0].outcome = 'completed';
  const reloaded = createSecurityAudit({ state: { securityAuditRecords: tampered }, deploymentId: 'deployment_test' });
  assert.throws(() => reloaded.verify(), /integrity/);

  // A record appended outside the chain is caught as soon as it is seen.
  state.securityAuditRecords.push({ ...state.securityAuditRecords.at(-1), sequence: 3 });
  await assert.rejects(audit.record(input), /integrity/);
});

test('audit query and export are tenant scoped, bounded, and secret free', async () => {
  const { audit } = fixture();
  await audit.record({
    organizationId: 'org_acme',
    actor: { kind: 'user', userId: 'user_1' },
    action: 'runtime.command',
    resource: { kind: 'command', id: 'createTicket' },
    decision: 'allow',
    outcome: 'completed',
    correlationId: 'request_acme',
  });
  await audit.record({
    organizationId: 'org_other',
    actor: { kind: 'user', userId: 'user_2' },
    action: 'runtime.command',
    resource: { kind: 'command', id: 'createTicket' },
    decision: 'deny',
    outcome: 'denied',
    correlationId: 'request_other',
  });

  const page = audit.query({ organizationId: 'org_acme', limit: 500 });
  assert.equal(page.records.length, 1);
  assert.equal(page.records[0].correlationId, 'request_acme');
  assert.throws(() => audit.query({ organizationId: 'org_acme', limit: 501 }), /limit/i);

  const exported = audit.export({ organizationId: 'org_acme', format: 'jsonl' });
  assert.equal(exported.content.includes('request_acme'), true);
  assert.equal(exported.content.includes('request_other'), false);
  assert.equal(exported.content.includes('secret'), false);
});

test('a break where records were lost is accepted only once the operator acknowledges exactly that break', async () => {
  const { state, audit } = fixture();
  const entry = (n) => ({ organizationId: 'org_acme', actor: { kind: 'user', userId: 'user_1' }, action: `step.${n}`, decision: 'allow', outcome: 'completed' });
  for (let n = 1; n <= 6; n++) await audit.record(entry(n));
  // A failed save lost records 3 and 4.
  state.securityAuditRecords.splice(2, 2);
  const fresh = createSecurityAudit({ state, deploymentId: 'deployment_test', save: async () => {} });
  assert.throws(() => fresh.verify(), /failed integrity verification/);
  await assert.rejects(fresh.acknowledgeLostRecords({ after: 1, resume: 5 }), /No break between audit records 1 and 5/);
  await fresh.acknowledgeLostRecords({ after: 2, resume: 5 });
  fresh.verify();
  const marker = state.securityAuditRecords.at(-1);
  assert.equal(marker.action, 'audit.records_lost');
  assert.equal(marker.sequence, 7, 'the marker follows the last kept sequence');
  assert.deepEqual(marker.resource, { kind: 'audit_records', id: '3-4' });
  const next = await fresh.record(entry(8));
  assert.equal(next.sequence, 8);
  await fresh.acknowledgeLostRecords({ after: 2, resume: 5 });
  assert.equal(state.securityAuditRecords.length, 6, 'acknowledging again adds nothing');
  // Any other change still fails: a tampered record, or another missing one.
  const reopened = () => createSecurityAudit({ state, deploymentId: 'deployment_test', save: async () => {} }).verify();
  reopened();
  state.securityAuditRecords.splice(4, 1);
  assert.throws(reopened, /failed integrity verification/);
});
