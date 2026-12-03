import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeRunner } from '../../packages/runner/src/index.mjs';
import { redactSecrets } from '../../apps/daemon/src/modules/execution/redaction.mjs';

const shell = (workspace, command, accessMode, secretEnv) =>
  executeRunner({ action: 'tool', workspace, name: 'shell', args: { command }, accessMode, secretEnv });

test('a trusted shell command gets project secrets as environment variables', async () => {
  const root = await mkdtemp(join(tmpdir(), 'convoy-secret-env-'));
  const result = await shell(root, 'printf "%s" "$API_KEY"', 'trusted', { API_KEY: 'sk-test-1' });
  assert.equal(result.output, 'sk-test-1');
  const without = await shell(root, 'printf "[%s]" "$API_KEY"', 'trusted');
  assert.equal(without.output, '[]');
});

test('a sandboxed shell command gets secrets only through its environment', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'convoy-secret-env-'));
  try {
    await shell(root, 'true');
  } catch {
    t.skip('Bubblewrap unavailable');
    return;
  }
  const result = await shell(root, 'printf "%s|%s|%s" "$API_KEY" "$HOME" "$GIT_CONFIG_GLOBAL"', 'contained', {
    API_KEY: 'sk-test-2',
  });
  assert.equal(result.output, 'sk-test-2|/tmp|');
  // Without secrets the sandbox still starts from an empty environment.
  assert.equal((await shell(root, 'printf "[%s]" "$API_KEY"', 'contained')).output, '[]');
});

test('invalid secrets are refused before anything runs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'convoy-secret-env-'));
  await assert.rejects(shell(root, 'true', 'trusted', { 'BAD-NAME': 'x' }), /Invalid secrets/);
  await assert.rejects(shell(root, 'true', 'trusted', { OK: 1 }), /Invalid secrets/);
});

test('secret values are masked in every string, line by line for multi-line values', () => {
  const secrets = { API_KEY: 'sk-live-123', CERT: 'line-one-aaaa\nline-two-bbbb', PIN: '12' };
  assert.deepEqual(
    redactSecrets(
      { output: 'key=sk-live-123 then line-two-bbbb', chunks: [{ text: 'line-one-aaaa' }], code: 0, pin: 'room 12' },
      secrets,
    ),
    { output: 'key=*** then ***', chunks: [{ text: '***' }], code: 0, pin: 'room 12' },
  );
  assert.equal(redactSecrets('nothing', {}), 'nothing');
});
