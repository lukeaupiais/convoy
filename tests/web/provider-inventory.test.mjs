import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/providers/provider-inventory.ts', import.meta.url),
  'utf8',
);
const number = ts.transpileModule(
  await readFile(new URL('../../apps/web/src/shared/lib/number.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ESNext } },
).outputText;
const js = ts
  .transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext },
  })
  .outputText.replace(
    "'../../shared/lib/number'",
    `'data:text/javascript;base64,${Buffer.from(number).toString('base64')}'`,
  );
const { providerConnectionRows, modelRouteRows } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('provider inventory exposes governed metadata without secret references', () => {
  const rows = providerConnectionRows(
    [
      {
        id: 'connection-1',
        providerId: 'openai',
        displayName: 'Organization OpenAI',
        owner: { kind: 'organization', organizationId: 'org-1' },
        endpoint: { origin: 'https://api.openai.com', region: 'us' },
        credentialRef: { kind: 'encrypted', reference: 'vault/very-secret' },
        state: 'ready',
        governance: { maximumConcurrency: 4, monthlyBudgetUsd: 250 },
        lastProbeAt: '2026-09-20T12:00:00.000Z',
      },
    ],
    [{ id: 'offering-1', providerConnectionId: 'connection-1', availability: 'available' }],
    false,
  );

  assert.deepEqual(rows, [
    {
      id: 'connection-1',
      name: 'Organization OpenAI',
      providerId: 'openai',
      owner: 'Organization',
      endpoint: 'https://api.openai.com · us',
      state: 'ready',
      stateLabel: 'Ready',
      offeringSummary: '1 model',
      governance: 'up to 4 requests at once · $250 monthly budget',
      lastProbeAt: '2026-09-20T12:00:00.000Z',
    },
  ]);
  assert.equal(JSON.stringify(rows).includes('very-secret'), false);
});

test('provider rows leave out defaults and show only unavailable models', () => {
  const [row] = providerConnectionRows(
    [
      {
        id: 'connection-2',
        providerId: 'openai',
        displayName: 'Personal',
        owner: { kind: 'user', userId: 'u' },
        credentialRef: { kind: 'none' },
        state: 'ready',
        governance: {},
      },
    ],
    [
      { id: 'a', providerConnectionId: 'connection-2', availability: 'available' },
      { id: 'b', providerConnectionId: 'connection-2', availability: 'degraded' },
    ],
    true,
  );
  assert.equal(row.endpoint, '');
  assert.equal(row.governance, '');
  assert.equal(row.offeringSummary, '2 models · 1 available');
});

test('a subscription connection reads as not signed in until someone signs in', () => {
  const connection = {
    id: 'subscription',
    providerId: 'openai-codex-subscription',
    displayName: 'ChatGPT subscription',
    owner: { kind: 'user', userId: 'u' },
    credentialRef: { kind: 'subscription', reference: 'chatgpt-oauth' },
    state: 'ready',
    governance: {},
  };
  const [signedOut] = providerConnectionRows([connection], [], false);
  assert.equal(signedOut.state, 'pending');
  assert.equal(signedOut.stateLabel, 'Not signed in');
  const [signedIn] = providerConnectionRows([connection], [], true);
  assert.equal(signedIn.stateLabel, 'Ready');
});

test('model route inventory summarizes fallback and candidate health without mutation controls', () => {
  const rows = modelRouteRows(
    [
      {
        id: 'route-1',
        name: 'Coding',
        purposes: ['coding', 'review'],
        candidates: [
          { connectionId: 'connection-1', offeringId: 'offering-1' },
          { connectionId: 'connection-2', offeringId: 'offering-2' },
        ],
        policy: { fallback: 'not-sent', maximumEstimatedCostUsdPerTurn: 0.25 },
        state: 'active',
      },
    ],
    [
      { id: 'offering-1', displayName: 'GPT', availability: 'available' },
      { id: 'offering-2', displayName: 'Local', availability: 'degraded' },
    ],
  );

  assert.deepEqual(rows, [
    {
      id: 'route-1',
      name: 'Coding',
      state: 'active',
      stateLabel: 'Active',
      detail: 'For coding, review · GPT → Local (degraded)',
      policy: 'Falls back if a request can’t be sent · Up to $0.25 per turn (estimated)',
    },
  ]);
});

test('model routes with the default policy leave it out', () => {
  const [row] = modelRouteRows(
    [
      {
        id: 'route-2',
        name: 'GPT',
        purposes: [],
        candidates: [{ connectionId: 'connection-1', offeringId: 'offering-1' }],
        policy: {},
        state: 'active',
      },
    ],
    [{ id: 'offering-1', displayName: 'GPT', availability: 'available' }],
  );
  // The only model has the route's name, so the row doesn't say it twice.
  assert.equal(row.detail, 'For any work');
  assert.equal(row.policy, '');
});

test('a route model that no longer exists reads as unavailable, not by its id', () => {
  const [row] = modelRouteRows(
    [
      {
        id: 'route-3',
        name: 'Review',
        purposes: ['review'],
        candidates: [{ connectionId: 'connection-1', offeringId: 'offering-gone' }],
        policy: {},
        state: 'active',
      },
    ],
    [],
  );
  assert.equal(row.detail, 'For review · Unavailable model');
});
