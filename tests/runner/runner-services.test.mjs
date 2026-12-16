import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';
import { declaredServices, serviceFetch } from '../../packages/runner/src/runner-services.mjs';

test('Only well-formed services the runner owner declared are listed', () => {
  assert.deepEqual(declaredServices({}), {});
  assert.deepEqual(declaredServices({ CONVOY_RUNNER_SERVICES: 'not json' }), {});
  assert.deepEqual(declaredServices({ CONVOY_RUNNER_SERVICES: '[8765]' }), {});
  assert.deepEqual(
    declaredServices({
      CONVOY_RUNNER_SERVICES: JSON.stringify({ 'system-view': 8765, Bad: 1, big: 70000, text: '80' }),
    }),
    { 'system-view': 8765 },
  );
});

test('A declared service answers without full access; an undeclared one is refused', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'convoy-service-'));
  const server = createServer((req, res) => res.end(`viewer ${req.url}`));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const env = { CONVOY_RUNNER_SERVICES: JSON.stringify({ 'system-view': server.address().port }) };
  const result = await serviceFetch(
    { workspace, service: 'system-view', method: 'GET', path: '/embedded/index.html', accessMode: 'contained' },
    undefined,
    env,
  );
  assert.equal(result.status, 200);
  assert.equal(Buffer.from(result.body, 'base64').toString(), 'viewer /embedded/index.html');
  await assert.rejects(serviceFetch({ workspace, service: 'other' }, undefined, env), /no other service/);
  await assert.rejects(serviceFetch({ workspace, service: '../x' }, undefined, env), /Invalid service name/);
  // Nothing declared in this runner's own environment.
  await assert.rejects(executeRunner({ action: 'service_fetch', workspace, service: 'system-view' }), /no system-view service/);
});
