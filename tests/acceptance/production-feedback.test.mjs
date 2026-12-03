import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { createErrorSources } from '../../apps/daemon/src/adapters/error-sources.mjs';

test('a production error becomes one ticket through the runtime, with its link in the snapshot', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-production-'));
  const sentry = {
    name: 'Sentry',
    validate: (input) => input,
    assertReady() {},
    async listIssues() {
      return [
        {
          id: '9',
          shortId: 'WEB-9',
          title: 'TypeError: x',
          culprit: 'a.ts',
          url: 'https://sentry.io/9',
          events: 2,
          users: 1,
          trend: [],
        },
      ];
    },
    async getIssue() {
      return {
        id: '9',
        shortId: 'WEB-9',
        title: 'TypeError: x',
        culprit: 'a.ts',
        url: 'https://sentry.io/9',
        events: 2,
        users: 1,
        trend: [],
        event: { exceptions: [] },
      };
    },
  };
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'fixture' }],
    auth: { token: async () => 'fixture', status: async () => ({ connected: true }) },
    generate: async function* () {},
    runners: { execute: async () => assert.fail('No runner expected.'), close: async () => {} },
    errorSources: createErrorSources({ sentry }),
  });
  t.after(async () => {
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = 'production-feedback-acceptance';
  const act = (action, fields = {}) => runtime.command({ action, client, ...fields });
  const projectId = (await runtime.snapshot(undefined, client)).projects[0].id;
  await act('saveProductionSource', {
    projectId,
    errors: {
      provider: 'sentry',
      organization: 'acme',
      projects: ['web'],
      credentialEnv: 'CONVOY_SENTRY_TOKEN_ACME',
    },
  });
  const ticket = await act('createTicketFromError', { projectId, issueId: '9' });
  assert.equal(ticket.title, 'Fix TypeError: x');
  assert.equal(ticket.priority, 'High');
  const again = await act('createTicketFromError', { projectId, issueId: '9' });
  assert.equal(again.id, ticket.id);
  const snapshot = await runtime.snapshot(undefined, client);
  assert.deepEqual(
    snapshot.productionErrorLinks.map((link) => [link.issueId, link.ticketId]),
    [['9', ticket.id]],
  );
  assert.equal(snapshot.tickets.filter((value) => value.title === 'Fix TypeError: x').length, 1);
  const { errors } = await act('productionErrors', { projectId });
  assert.equal(errors[0].ticketId, ticket.id);
});
