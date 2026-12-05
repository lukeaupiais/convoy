import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/models.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText;
const { modelChoices, modelReady, defaultModel, offersEffort } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const connection = (id, kind, state = 'ready') => ({ id, credentialRef: { kind }, state });
const route = (id, connectionId, state = 'active') => ({
  id,
  name: `Route ${id}`,
  state,
  candidates: [{ connectionId, offeringId: 'o' }],
});
const runtime = ({ signedIn = false, routes = [], connections = [] } = {}) => ({
  auth: { connected: signedIn },
  models: [{ id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol' }],
  modelRoutes: routes,
  providerConnections: connections,
});

test('an API provider can run a chat without the ChatGPT sign-in', () => {
  const state = runtime({
    routes: [route('api', 'openai')],
    connections: [connection('openai', 'encrypted')],
  });
  assert.equal(modelReady(state, 'api'), true);
  assert.equal(modelReady(state, 'gpt-5.6-sol'), false);
  assert.equal(defaultModel(state), 'api');
});

test('subscription models wait for the sign-in, and routes that only reach them are not listed twice', () => {
  const routes = [route('sub', 'chatgpt')];
  const connections = [connection('chatgpt', 'subscription')];
  assert.deepEqual(
    modelChoices(runtime({ routes, connections })).map((choice) => choice.id),
    ['gpt-5.6-sol'],
  );
  assert.equal(modelReady(runtime({ routes, connections }), 'gpt-5.6-sol'), false);
  assert.equal(modelReady(runtime({ routes, connections, signedIn: true }), 'gpt-5.6-sol'), true);
});

test('a route that can fall back from the subscription to an API key runs without the sign-in', () => {
  const mixed = {
    ...route('mixed', 'chatgpt'),
    candidates: [
      { connectionId: 'chatgpt', offeringId: 'a' },
      { connectionId: 'openai', offeringId: 'b' },
    ],
  };
  const state = runtime({
    routes: [mixed],
    connections: [connection('chatgpt', 'subscription'), connection('openai', 'encrypted')],
  });
  assert.equal(modelReady(state, 'mixed'), true);
});

test('disabled routes and routes on unready connections cannot run', () => {
  const state = runtime({
    routes: [route('off', 'openai', 'disabled'), route('down', 'revoked')],
    connections: [connection('openai', 'encrypted'), connection('revoked', 'encrypted', 'revoked')],
  });
  assert.deepEqual(
    modelChoices(state).map((choice) => [choice.id, choice.ready]),
    [
      ['down', false],
      ['gpt-5.6-sol', false],
    ],
  );
});

test('the chosen model is kept; otherwise the first that can run is picked', () => {
  const state = runtime({
    signedIn: true,
    routes: [route('down', 'revoked')],
    connections: [connection('revoked', 'encrypted', 'revoked')],
  });
  assert.equal(defaultModel(state, 'down'), 'down');
  assert.equal(defaultModel(state, 'gone'), 'gpt-5.6-sol');
  assert.equal(defaultModel(runtime()), 'gpt-5.6-sol');
});

test('effort is offered for subscription models and routes whose models all take it', () => {
  const offering = (id, reasoning) => ({ id, verifiedCapabilities: { reasoning } });
  const state = {
    models: [{ id: 'gpt-5.6-sol' }],
    modelRoutes: [
      { id: 'claude', candidates: [{ offeringId: 'opus' }] },
      { id: 'mixed', candidates: [{ offeringId: 'opus' }, { offeringId: 'local' }] },
    ],
    modelOfferings: [offering('opus', true), offering('local', false)],
  };
  assert.equal(offersEffort(state, 'gpt-5.6-sol'), true);
  assert.equal(offersEffort(state, 'claude'), true);
  assert.equal(offersEffort(state, 'mixed'), false);
  assert.equal(offersEffort(state, 'unknown'), false);
});

test('image routes are not offered as chat models', () => {
  const state = runtime({
    routes: [route('chat', 'openai'), { ...route('draw', 'openai'), purposes: ['image'] }],
    connections: [connection('openai', 'encrypted')],
  });
  assert.deepEqual(
    modelChoices(state).map((choice) => choice.id),
    ['chat', 'gpt-5.6-sol'],
  );
});
