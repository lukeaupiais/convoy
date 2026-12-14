import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/chat/recent-chats.ts', import.meta.url),
  'utf8',
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { recentChats, runSessionIds, chatsNeedingYou } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

const at = (days, hour = 9) => new Date(2026, 11, 10 - days, hour).toISOString();
const chat = (id, updatedAt, extra = {}) => ({ id, title: id, sessionId: `s-${id}`, updatedAt, ...extra });

test('sidebar chats: only the project’s own chats, pinned first, then newest', () => {
  const state = {
    tickets: [{ executionSessionId: 's-run' }],
    sessions: [
      { id: 's-waiting', status: 'waiting_approval' },
      { id: 's-elsewhere', status: 'waiting_question' },
    ],
    conversations: [
      chat('old', at(5), { projectId: 'afio' }),
      chat('yesterday', at(1), { projectId: 'afio' }),
      chat('waiting', at(0, 10), { projectId: 'afio' }),
      chat('pinned', at(9), { projectId: 'afio', pinned: true }),
      chat('no-project', at(3)),
      chat('elsewhere', at(0, 11), { projectId: 'jobs' }),
      chat('run', at(0), { projectId: 'afio' }),
      chat('helper', at(0), { projectId: 'afio', helperOf: 's-old' }),
      chat('scheduled', at(0), { projectId: 'afio', scheduledTaskId: 't' }),
      chat('archived', at(0), { projectId: 'afio', archived: true }),
    ],
  };
  assert.deepEqual(
    recentChats(state, 'afio').map((c) => [c.id, c.needsYou]),
    [
      ['pinned', false],
      ['waiting', true],
      ['yesterday', false],
      ['no-project', false],
      ['old', false],
    ],
  );
  assert.equal(recentChats(state, 'afio', 2).length, 2);
  assert.deepEqual(recentChats(state, 'jobs').map((c) => c.id), ['elsewhere', 'no-project']);
  assert.deepEqual(chatsNeedingYou(state), { afio: 1, jobs: 1 });
});

test('workflow runs are runs even when no card points at them', () => {
  const state = {
    tickets: [{ executionSessionId: 's-card-run' }],
    sessions: [{ id: 's-discovery', workflowRunId: 'run-1' }, { id: 's-old-run', workflowRunId: 'run-0' }, { id: 's-mine' }],
    conversations: [chat('discovery', at(0)), chat('old-run', at(0)), chat('card-run', at(0)), chat('mine', at(0))],
  };
  assert.deepEqual([...runSessionIds(state)].sort(), ['s-card-run', 's-discovery', 's-old-run']);
  assert.deepEqual(recentChats(state).map((c) => c.id), ['mine']);
});
