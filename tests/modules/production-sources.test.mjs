import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProduction } from '../../apps/daemon/src/modules/work/production.mjs';
import {
  createDeploySources,
  createGithubDeployments,
} from '../../apps/daemon/src/adapters/deploy-sources.mjs';
import { createArgoCdDeploys } from '../../apps/daemon/src/adapters/argocd-deploys.mjs';
import {
  createAlertSources,
  createAlertmanagerAlerts,
} from '../../apps/daemon/src/adapters/alert-sources.mjs';
import { createGithubPullRequests } from '../../apps/daemon/src/adapters/github-pull-requests.mjs';

const deploy = (id, environment, state, createdAt, extra = {}) => ({
  id,
  environment,
  state,
  sha: `sha${id}`,
  ref: 'main',
  message: `Change ${id}`,
  author: 'luke',
  url: '',
  environmentUrl: '',
  createdAt,
  ...extra,
});

test('GitHub deploys use a connection repository, and the newest ready deploy per environment is current', async () => {
  const state = {
    projects: [{ id: 'p1', organizationId: 'personal' }],
    githubConnections: [
      { id: 'g1', organizationId: 'personal', repositories: ['acme/app'] },
      { id: 'g2', organizationId: 'other', repositories: ['acme/app'] },
    ],
  };
  const github = {
    async listDeployments(connection, repository) {
      assert.equal(connection.id, 'g1');
      assert.equal(repository, 'acme/app');
      return [
        deploy('1', 'Production', 'ready', '2026-12-01T10:00:00Z'),
        deploy('2', 'Production', 'ready', '2026-12-03T10:00:00Z', {
          message: 'Apply coupons (CVY-38)',
        }),
        deploy('3', 'Preview', 'building', '2026-12-03T11:00:00Z', { ref: 'cvy-42-coupon-plan' }),
        deploy('4', 'Production', 'failed', '2026-12-03T12:00:00Z'),
      ];
    },
  };
  const deploySources = createDeploySources({ github: createGithubDeployments(github) });
  const production = createProduction({ state, save: async () => {}, deploySources });
  const save = (deploys) =>
    production.command({ action: 'saveProductionSource', projectId: 'p1', deploys });
  await assert.rejects(
    production.command({ action: 'productionDeploys', projectId: 'p1' }),
    /Connect a deploy source/,
  );
  await assert.rejects(
    save({ provider: 'github', githubConnectionId: 'g2', repository: 'acme/app' }),
    /not found/,
  );
  await assert.rejects(
    save({ provider: 'github', githubConnectionId: 'g1', repository: 'acme/other' }),
    /not on this/,
  );
  await assert.rejects(save({ provider: 'vercel' }), /Deploy source vercel is unavailable/);
  await assert.rejects(
    production.command({ action: 'saveProductionSource', projectId: 'p1' }),
    /Connect an error tracker, an alert source, or a deploy source/,
  );
  await save({ provider: 'github', githubConnectionId: 'g1', repository: 'acme/app' });
  const { deploys } = await production.command({ action: 'productionDeploys', projectId: 'p1' });
  assert.deepEqual(
    deploys.map((value) => [value.id, value.current, value.ticketId, value.source]),
    [
      ['4', false, undefined, 'GitHub'],
      ['3', false, 42, 'GitHub'],
      ['2', true, 38, 'GitHub'],
      ['1', false, undefined, 'GitHub'],
    ],
  );
});

test('the GitHub client reads deployments with their latest status and commit subject', async () => {
  process.env.CONVOY_GITHUB_TOKEN_TEST = 'secret';
  const paths = [];
  const fetcher = async (url) => {
    const path = new URL(url).pathname;
    paths.push(path);
    const body = path.endsWith('/deployments')
      ? [
          {
            id: 5,
            sha: 'abc',
            ref: 'main',
            environment: 'Production',
            creator: { login: 'vercel[bot]' },
            created_at: '2026-12-03T10:00:00Z',
          },
        ]
      : path.endsWith('/statuses')
        ? [
            {
              state: 'success',
              target_url: 'https://vercel.com/acme/app/5',
              environment_url: 'https://app.acme.dev',
            },
          ]
        : { commit: { message: 'Apply coupons (CVY-38)\n\nBody' } };
    return { ok: true, status: 200, json: async () => body };
  };
  const github = createGithubPullRequests({ fetcher });
  const connection = { credentialEnv: 'CONVOY_GITHUB_TOKEN_TEST', repositories: ['acme/app'] };
  const [first] = await github.listDeployments(connection, 'acme/app');
  assert.deepEqual(
    [first.state, first.message, first.url, first.environmentUrl, first.author],
    [
      'ready',
      'Apply coupons (CVY-38)',
      'https://vercel.com/acme/app/5',
      'https://app.acme.dev',
      'vercel[bot]',
    ],
  );
  await github.listDeployments(connection, 'acme/app');
  assert.equal(paths.filter((path) => path.includes('/commits/')).length, 1);
});

test('Argo CD deploys are each application sync history, with a running sync on top', async () => {
  process.env.CONVOY_ARGOCD_TOKEN_TEST = 'secret';
  const requests = [];
  const fetcher = async (url, init) => {
    requests.push([new URL(url).pathname, init.headers.Authorization]);
    const body = url.includes('/revisions/')
      ? { author: 'Luke <l@x>', message: 'Promote 1.2.3-abc (CVY-7)\n\nbody' }
      : {
          metadata: { namespace: 'argocd' },
          status: {
            history: [
              {
                id: 1,
                revision: 'aaa',
                deployedAt: '2026-12-01T10:00:00Z',
                initiatedBy: { automated: true },
              },
              {
                id: 2,
                revision: 'bbb',
                deployedAt: '2026-12-02T10:00:00Z',
                initiatedBy: { username: 'admin' },
              },
            ],
            operationState: {
              phase: 'Running',
              startedAt: '2026-12-03T10:00:00Z',
              syncResult: { revision: 'ccc' },
            },
          },
        };
    return { ok: true, status: 200, json: async () => body };
  };
  const argocd = createArgoCdDeploys({ fetcher });
  assert.throws(
    () =>
      argocd.validate({
        server: 'http://argo',
        credentialEnv: 'CONVOY_ARGOCD_TOKEN_TEST',
        applications: [],
      }),
    /https/,
  );
  assert.throws(
    () =>
      argocd.validate({
        server: 'https://argo.acme.dev',
        credentialEnv: 'TOKEN',
        applications: [{ name: 'erp', environment: 'Production' }],
      }),
    /CONVOY_ARGOCD_TOKEN_/,
  );
  assert.throws(
    () =>
      argocd.validate({
        server: 'https://argo.acme.dev',
        credentialEnv: 'CONVOY_ARGOCD_TOKEN_TEST',
        applications: [{ name: 'erp' }],
      }),
    /Name the environment/,
  );
  const settings = argocd.validate({
    server: 'https://argo.acme.dev/',
    credentialEnv: 'CONVOY_ARGOCD_TOKEN_TEST',
    applications: [{ name: 'erp-shared', environment: 'Production' }],
  });
  const deploys = await argocd.listDeploys(settings);
  assert.deepEqual(
    deploys.map((value) => [value.state, value.sha, value.author, value.createdAt]),
    [
      ['building', 'ccc', 'Luke', '2026-12-03T10:00:00Z'],
      ['ready', 'bbb', 'admin', '2026-12-02T10:00:00Z'],
      ['ready', 'aaa', 'Argo CD', '2026-12-01T10:00:00Z'],
    ],
  );
  assert.equal(deploys[1].message, 'Promote 1.2.3-abc (CVY-7)');
  assert.equal(deploys[1].url, 'https://argo.acme.dev/applications/argocd/erp-shared');
  assert.equal(requests[0][1], 'Bearer secret');
});

test('Alertmanager alerts are read with matchers, and a firing alert becomes one ticket', async () => {
  const urls = [];
  const fetcher = async (url) => {
    urls.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => [
        {
          fingerprint: 'f1',
          labels: {
            alertname: 'ERPBackendHighErrorRate',
            severity: 'critical',
            namespace: 'erp-shared',
            job: 'erp-backend',
          },
          annotations: { summary: 'Backend 5xx above 5%', description: 'Error rate is 8%.' },
          startsAt: '2026-12-03T10:00:00Z',
          generatorURL: 'https://prometheus.acme.dev/graph?g0.expr=x',
        },
      ],
    };
  };
  const alertmanager = createAlertmanagerAlerts({ fetcher });
  assert.throws(() => alertmanager.validate({ url: 'ftp://x', matchers: [] }), /http or https/);
  assert.throws(
    () => alertmanager.validate({ url: 'http://am:9093', matchers: ['namespace erp'] }),
    /label="value"/,
  );
  const state = { projects: [{ id: 'p1', organizationId: 'personal' }], boards: [] };
  const production = createProduction({
    state,
    save: async () => {},
    alertSources: createAlertSources({ alertmanager }),
  });
  await production.command({
    action: 'saveProductionSource',
    projectId: 'p1',
    alerts: {
      provider: 'alertmanager',
      url: 'http://100.86.115.9:9093/',
      matchers: ['namespace=~"erp.*"'],
    },
  });
  const { alerts } = await production.command({ action: 'productionAlerts', projectId: 'p1' });
  assert.match(
    decodeURIComponent(urls[0]),
    /^http:\/\/100\.86\.115\.9:9093\/api\/v2\/alerts\?active=true&silenced=false&inhibited=false&filter=namespace=~"erp\.\*"$/,
  );
  assert.deepEqual(
    [alerts[0].name, alerts[0].severity, alerts[0].source, alerts[0].labels],
    [
      'ERPBackendHighErrorRate',
      'critical',
      'Alertmanager',
      [{ key: 'namespace', value: 'erp-shared' }],
    ],
  );
  const plan = await production.ticketFromSignal({
    action: 'createTicketFromAlert',
    projectId: 'p1',
    alertId: 'f1',
  });
  assert.equal(plan.command.title, 'Fix ERPBackendHighErrorRate: Backend 5xx above 5%');
  assert.match(plan.command.description, /Error rate is 8%\.\n\nLabels: namespace=erp-shared/);
  assert.equal(plan.link.issueId, 'alert:f1');
  await production.linkSignal(plan.link, { id: 9 });
  assert.deepEqual(
    await production.ticketFromSignal({
      action: 'createTicketFromAlert',
      projectId: 'p1',
      alertId: 'f1',
    }),
    { ticketId: 9 },
  );
  const again = await production.command({ action: 'productionAlerts', projectId: 'p1' });
  assert.equal(again.alerts[0].ticketId, 9);
  await assert.rejects(
    production.ticketFromSignal({
      action: 'createTicketFromAlert',
      projectId: 'p1',
      alertId: 'gone',
    }),
    /no longer firing/,
  );
});
