import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorkTypes,
  defaultWorkTypes,
} from '../../apps/daemon/src/modules/work/work-types.mjs';

const fixture = () => {
  const state = {
    projects: [{ id: 'alpha' }],
    tickets: [
      { id: 1, projectId: 'alpha', workType: 'epic' },
      { id: 2, projectId: 'alpha', workType: 'story', parentId: 1 },
      { id: 3, projectId: 'alpha' },
    ],
  };
  return { state, types: createWorkTypes({ state }) };
};

test('every project starts with Jira-style work types', () => {
  const { state } = fixture();
  assert.deepEqual(
    state.projects[0].workTypes.map((t) => t.id),
    defaultWorkTypes().map((t) => t.id),
  );
});

test('a project can rename, add and drop unused work types', () => {
  const { state, types } = fixture();
  const next = [
    ...state.projects[0].workTypes.filter((t) => t.id !== 'bug'),
    { id: 'spike', name: 'Spike', icon: 'beaker', color: 'amber' },
  ];
  next[2] = { ...next[2], name: 'User story' };
  types.command({ action: 'saveWorkTypes', projectId: 'alpha', workTypes: next });
  assert.equal(state.projects[0].workTypes.find((t) => t.id === 'story').name, 'User story');
  assert.equal(types.known('alpha', 'spike'), true);
  assert.equal(types.known('alpha', 'bug'), false);
});

test('types in use, duplicate IDs and impossible top-level types are refused', () => {
  const { state, types } = fixture();
  const all = state.projects[0].workTypes;
  assert.throws(
    () =>
      types.command({
        action: 'saveWorkTypes',
        projectId: 'alpha',
        workTypes: all.filter((t) => t.id !== 'task'),
      }),
    /Tickets still use task/,
  );
  assert.throws(
    () =>
      types.command({ action: 'saveWorkTypes', projectId: 'alpha', workTypes: [...all, all[0]] }),
    /own short ID/,
  );
  assert.throws(
    () =>
      types.command({
        action: 'saveWorkTypes',
        projectId: 'alpha',
        workTypes: all.map((t) => (t.id === 'story' ? { ...t, topLevel: true } : t)),
      }),
    /sit under another ticket/,
  );
  assert.throws(
    () => types.command({ action: 'saveWorkTypes', projectId: 'alpha', workTypes: [] }),
    /1–30/,
  );
});

test('new tickets get the asked type, Sub-task under a parent, else the board type or Task', () => {
  const { types } = fixture();
  assert.equal(types.creationType({ projectId: 'alpha', workType: 'bug' }), 'bug');
  assert.equal(types.creationType({ projectId: 'alpha', parentId: 2 }), 'subtask');
  assert.equal(types.creationType({ projectId: 'alpha' }, 'story'), 'story');
  assert.equal(types.creationType({ projectId: 'alpha' }, 'support'), 'support');
  assert.equal(types.creationType({ projectId: 'alpha' }), 'task');
  assert.throws(() => types.creationType({ projectId: 'alpha', workType: 'saga' }), /work types/);
});

test('a ticket with a parent cannot become top-level', () => {
  const { state, types } = fixture();
  assert.throws(() => types.checkChange(state.tickets[1], 'epic'), /Remove the parent/);
  types.checkChange(state.tickets[2], 'milestone');
});

test('a type that tickets already use is added to the project list', () => {
  const state = {
    projects: [{ id: 'alpha', workTypes: defaultWorkTypes() }],
    tickets: [{ id: 1, projectId: 'alpha', workType: 'support' }],
  };
  const types = createWorkTypes({ state });
  assert.ok(types.known('alpha', 'support'));
  assert.equal(state.projects[0].workTypes.at(-1).name, 'Support');
});
