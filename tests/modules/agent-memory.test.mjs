import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentMemory } from '../../apps/daemon/src/modules/agents/index.mjs';

const fixture = () => ({
  projects: [{ id: 'p1', organizationId: 'org', name: 'Job Search', memory: [{ id: 'a', text: 'Remote-only roles', at: '2026-12-01T00:00:00Z' }, { id: 'b', text: 'Never apply to Ambev', at: '2026-12-02T00:00:00Z' }] }],
  organizations: { organizations: [{ id: 'org', displayName: 'Personal' }] },
  identity: { users: [{ id: 'local', displayName: 'Luke' }] },
  workflows: [{ id: 'apply', name: 'Apply to the role', projectId: 'p1', version: 1 }],
});
const agent = { by: { kind: 'agent', label: 'Run' }, trusted: true };

test('old project notes become one Notes document', () => {
  const state = fixture();
  createAgentMemory({ state });
  assert.equal(state.projects[0].memory, undefined);
  assert.equal(state.memories.length, 1);
  assert.equal(state.memories[0].title, 'Notes');
  assert.equal(state.memories[0].body, '- Remote-only roles\n- Never apply to Ambev');
  assert.deepEqual(state.memories[0].scope, { kind: 'project', id: 'p1' });
});

test('a workflow run sees its person, workspace, project and workflow, and writes to the scope it names', () => {
  const state = fixture();
  const memory = createAgentMemory({ state });
  const run = { executionPrincipal: { kind: 'user', userId: 'local' }, workflowRunId: 'r1', workflow: { id: 'apply' } };
  assert.deepEqual(memory.scopesFor(run, 'p1').map((scope) => scope.kind), ['user', 'organization', 'project', 'workflow']);
  const chat = {};
  assert.deepEqual(memory.scopesFor(chat, 'p1').map((scope) => scope.kind), ['user', 'organization', 'project']);
  assert.throws(() => memory.agentChange(chat, 'p1', 'create', { scope: 'workflow', title: 'x', use_when: 'y', content: 'z' }, agent), /no workflow memory/);
  const made = memory.agentChange(run, 'p1', 'create', { scope: 'user', title: 'About you', use_when: 'personal facts', content: 'Degree: in progress' }, agent);
  assert.equal(made.scopeLabel, 'You');
  assert.match(memory.prompt(run, 'p1'), /\[mem_\w+\] You › About you: use when personal facts/);
  assert.throws(() => memory.agentChange(run, 'p1', 'edit', { id: made.documentId, old_text: 'nothing like this', new_text: 'x' }, agent), /not found/);
  assert.throws(() => memory.read({ executionPrincipal: { kind: 'user', userId: 'someone' } }, 'p1', made.documentId), /No memory/);
});

test('a suggested edit is kept as a new version unless the document moved on', () => {
  const state = fixture();
  const memory = createAgentMemory({ state });
  const id = state.memories[0].id;
  const suggested = memory.agentChange({}, 'p1', 'edit', { id, old_text: '', new_text: '- Londrina, PR' }, { ...agent, trusted: false });
  assert.equal(suggested.reason, 'untrusted');
  memory.command({ action: 'keepMemorySuggestion', id: suggested.suggestionId }, { kind: 'user', userId: 'local' });
  assert.equal(state.memories[0].revision, 2);
  assert.match(state.memories[0].body, /Londrina/);
  const stale = memory.agentChange({}, 'p1', 'edit', { id, old_text: '', new_text: '- one' }, { ...agent, trusted: false });
  memory.agentChange({}, 'p1', 'edit', { id, old_text: '', new_text: '- two' }, agent);
  assert.throws(() => memory.command({ action: 'keepMemorySuggestion', id: stale.suggestionId }), /changed since/);
});
