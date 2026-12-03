import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProduction } from '../../apps/daemon/src/modules/work/production.mjs';
import { createSentryErrors } from '../../apps/daemon/src/adapters/sentry-errors.mjs';
import { createErrorSources } from '../../apps/daemon/src/adapters/error-sources.mjs';

const issue = (id, overrides = {}) => ({
  id,
  shortId: `WEB-${id}`,
  title: `TypeError ${id}`,
  culprit: 'billing/checkout.ts in applyCoupon',
  url: `https://sentry.io/issues/${id}/`,
  events: 3,
  users: 2,
  lastSeen: '2026-12-03T12:00:00Z',
  trend: [0, 1, 2],
  ...overrides,
});

function setup() {
  const state = {
    projects: [{ id: 'p1', organizationId: 'personal' }],
    boards: [{ id: 'b1', projectIds: ['p1'], columns: [{ id: 'todo', value: 'To do' }] }],
  };
  const calls = [];
  const sentry = {
    name: 'Sentry',
    validate: createSentryErrors().validate,
    async listIssues(_source, options) {
      calls.push(['list', options]);
      return [issue('11'), issue('12')];
    },
    async getIssue(_source, id) {
      calls.push(['get', id]);
      return {
        ...issue(id),
        firstRelease: 'a91f3c2',
        event: {
          exceptions: [
            {
              type: 'TypeError',
              value: 'x',
              frames: [
                { file: 'node_modules/x.js', inApp: false },
                { file: 'billing/checkout.ts', line: 48, inApp: true },
              ],
            },
          ],
        },
      };
    },
    async probe() {
      return { projectCount: 1 };
    },
  };
  let clock = Date.parse('2026-12-03T12:00:00Z');
  const production = createProduction({
    state,
    save: async () => {},
    errorSources: createErrorSources({ sentry }),
    now: () => new Date(clock),
  });
  return { state, production, calls, tick: (ms) => (clock += ms) };
}

const sentrySettings = {
  provider: 'sentry',
  organization: 'affio',
  projects: ['affio-web'],
  credentialEnv: 'CONVOY_SENTRY_TOKEN_AFFIO',
};

test('production settings validate the Sentry token variable and keep one source per project', async () => {
  const { production, state } = setup();
  await assert.rejects(
    production.command({
      action: 'saveProductionSource',
      projectId: 'p1',
      errors: { ...sentrySettings, credentialEnv: 'TOKEN' },
    }),
    /CONVOY_SENTRY_TOKEN_/,
  );
  await assert.rejects(
    production.command({
      action: 'saveProductionSource',
      projectId: 'p1',
      errors: { ...sentrySettings, host: 'http://sentry.local' },
    }),
    /https/,
  );
  const saved = await production.command({
    action: 'saveProductionSource',
    projectId: 'p1',
    errors: sentrySettings,
  });
  assert.equal(saved.errors.host, 'https://sentry.io');
  assert.equal(saved.organizationId, 'personal');
  await assert.rejects(
    production.command({
      action: 'saveProductionSource',
      projectId: 'p1',
      revision: 0,
      errors: sentrySettings,
    }),
    /changed/,
  );
  await production.command({
    action: 'saveProductionSource',
    projectId: 'p1',
    revision: 1,
    errors: { ...sentrySettings, projects: ['a', 'a', 'b'] },
  });
  assert.deepEqual(
    state.productionSources.map((value) => value.errors.projects),
    [['a', 'b']],
  );
});

test('errors are read from Sentry, cached for a minute, and need a connected source', async () => {
  const { production, calls, tick } = setup();
  await assert.rejects(
    production.command({ action: 'productionErrors', projectId: 'p1' }),
    /Connect an error tracker/,
  );
  await production.command({
    action: 'saveProductionSource',
    projectId: 'p1',
    errors: sentrySettings,
  });
  const first = await production.command({
    action: 'productionErrors',
    projectId: 'p1',
    environment: 'production',
  });
  assert.deepEqual(
    first.errors.map((error) => error.id),
    ['11', '12'],
  );
  assert.equal(first.errors[0].source, 'Sentry');
  await assert.rejects(
    production.command({
      action: 'saveProductionSource',
      projectId: 'p1',
      revision: 1,
      errors: { provider: 'nope' },
    }),
    /Error source nope is unavailable/,
  );
  await production.command({
    action: 'productionErrors',
    projectId: 'p1',
    environment: 'production',
  });
  assert.equal(calls.filter(([kind]) => kind === 'list').length, 1);
  tick(61_000);
  await production.command({
    action: 'productionErrors',
    projectId: 'p1',
    environment: 'production',
  });
  assert.equal(calls.filter(([kind]) => kind === 'list').length, 2);
  assert.deepEqual(calls[0][1], { environment: 'production', period: '24h' });
});

test('an error becomes one ticket in the first board column, and later lists show its ticket', async () => {
  const { production } = setup();
  await production.command({
    action: 'saveProductionSource',
    projectId: 'p1',
    errors: sentrySettings,
  });
  const plan = await production.ticketFromSignal({
    action: 'createTicketFromError',
    projectId: 'p1',
    issueId: '11',
  });
  assert.equal(plan.command.action, 'createTicket');
  assert.equal(plan.command.requestId, 'production-error-11');
  assert.equal(plan.command.boardId, 'b1');
  assert.equal(plan.command.status, 'To do');
  assert.equal(plan.command.priority, 'High');
  assert.match(plan.command.description, /`billing\/checkout\.ts` line 48/);
  assert.match(plan.command.description, /since release a91f3c2/);
  await production.linkSignal(plan.link, { id: 42 });
  assert.deepEqual(
    await production.ticketFromSignal({
      action: 'createTicketFromError',
      projectId: 'p1',
      issueId: '11',
    }),
    {
      ticketId: 42,
    },
  );
  const { errors } = await production.command({ action: 'productionErrors', projectId: 'p1' });
  assert.equal(errors.find((error) => error.id === '11').ticketId, 42);
  assert.equal(errors.find((error) => error.id === '12').ticketId, undefined);
});

test('the Sentry adapter reads issues and the latest event with the server token', async () => {
  process.env.CONVOY_SENTRY_TOKEN_TEST = 'secret';
  const requests = [];
  const fetcher = async (url, init) => {
    requests.push([url, init.headers.Authorization]);
    const body = url.includes('/issues/?')
      ? [
          {
            id: '7',
            shortId: 'WEB-7',
            title: 'TypeError: x',
            count: '5',
            userCount: 2,
            lastSeen: '2026-12-03T12:00:00Z',
            project: { slug: 'web' },
            stats: {
              '24h': [
                [1, 0],
                [2, 3],
              ],
            },
          },
        ]
      : url.endsWith('/events/latest/')
        ? {
            eventID: 'e1',
            tags: [{ key: 'environment', value: 'production' }],
            entries: [
              {
                type: 'exception',
                data: {
                  values: [
                    {
                      type: 'TypeError',
                      value: 'x',
                      stacktrace: {
                        frames: [
                          { filename: 'a.ts', lineNo: 1, inApp: false },
                          { filename: 'b.ts', lineNo: 2, inApp: true, context: [[2, 'boom()']] },
                        ],
                      },
                    },
                  ],
                },
              },
              {
                type: 'breadcrumbs',
                data: {
                  values: [
                    {
                      timestamp: 't',
                      category: 'http',
                      level: 'info',
                      data: { method: 'POST', url: '/api', status_code: 200 },
                    },
                  ],
                },
              },
            ],
          }
        : {
            id: '7',
            shortId: 'WEB-7',
            title: 'TypeError: x',
            count: '5',
            userCount: 2,
            project: { slug: 'web' },
          };
    return { ok: true, status: 200, json: async () => body };
  };
  const sentry = createSentryErrors({ fetcher });
  const source = {
    host: 'https://sentry.io',
    organization: 'acme',
    projects: ['web'],
    credentialEnv: 'CONVOY_SENTRY_TOKEN_TEST',
  };
  const [listed] = await sentry.listIssues(source, { environment: 'production' });
  assert.equal(listed.events, 5);
  assert.deepEqual(listed.trend, [0, 3]);
  assert.match(
    decodeURIComponent(requests[0][0]),
    /projects\/acme\/web\/issues\/\?query=is:unresolved\+lastSeen:-24h\+environment:"production"/,
  );
  assert.equal(requests[0][1], 'Bearer secret');
  const detail = await sentry.getIssue(source, '7');
  assert.equal(detail.event.exceptions[0].frames[0].file, 'b.ts');
  assert.deepEqual(detail.event.exceptions[0].frames[0].context, [{ line: 2, code: 'boom()' }]);
  assert.equal(detail.event.breadcrumbs[0].message, 'POST /api 200');
  assert.equal(detail.event.environment, 'production');
  await assert.rejects(sentry.getIssue({ ...source, projects: ['other'] }, '7'), /could not find/);
  await assert.rejects(sentry.getIssue(source, '../x'), /number/);
});
