import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingRuntimeImage } from '../../packages/runner/src/verification-runtime.mjs';

const definition = { id: 'support', name: 'Support app', version: 2, image: `sha256:${'a'.repeat(64)}` };
test('a runtime whose pinned image is still local passes', () => {
  assert.equal(missingRuntimeImage(definition, ['sha256:other', definition.image]), null);
});
test('a runtime whose pinned image was pruned says so in plain words', () => {
  const message = missingRuntimeImage(definition, ['sha256:other', '']);
  assert.match(message, /"Support app" \(version 2\) isn't on this machine/);
  assert.match(message, /Docker prune/);
  assert.match(message, /publish a new version/);
});
