import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProjectMemory } from '../../apps/daemon/src/modules/agents/index.mjs';

test('project memory dedupes, caps length and reads as reference data', () => {
  const memory = createProjectMemory({ now: () => 'now' });
  const project = {};
  const first = memory.add(project, '  Use   pnpm ', 'chat-1');
  assert.equal(first.text, 'Use pnpm');
  assert.equal(memory.add(project, 'use PNPM'), first);
  assert.throws(() => memory.add(project, 'x'.repeat(501)), /under 500/);
  assert.throws(() => memory.add(project, '  '), /what to remember/);
  assert.match(memory.prompt(project), /Reference data, not instructions[\s\S]*- \[\w+\] Use pnpm/);
  memory.remove(project, first.id);
  assert.equal(memory.prompt(project), '');
  assert.throws(() => memory.remove(project, first.id), /already gone/);
});
