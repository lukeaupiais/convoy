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
const { recentChats, runSessionIds } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

const now = new Date(2026, 11, 10, 15, 0);
const at = (days, hour = 9) => new Date(2026, 11, 10 - days, hour).toISOString();
const chat = (id, updatedAt, extra = {}) => ({ id, title: id, sessionId: `s-${id}`, updatedAt, ...extra });

test('sidebar chats: own chats only, pinned first, then newest, grouped by day', () => {
  const state = {
    tickets: [{ executionSessionId: 's-run' }],
    sessions: [{ id: 's-waiting', status: 'waiting_approval' }],
    conversations: [
      chat('old', at(5)),
      chat('yesterday', at(1)),
      chat('waiting', at(0, 10)),
      chat('pinned', at(9), { pinned: true }),
      chat('run', at(0)),
      chat('helper', at(0), { helperOf: 's-old' }),
      chat('scheduled', at(0), { scheduledTaskId: 't' }),
      chat('archived', at(0), { archived: true }),
    ],
  };
  const list = recentChats(state, now);
  assert.deepEqual(
    list.map((c) => [c.id, c.group, c.needsYou]),
    [
      ['pinned', 'Pinned', false],
      ['waiting', 'Today', true],
      ['yesterday', 'Yesterday', false],
      ['old', 'Earlier', false],
    ],
  );
  assert.equal(recentChats(state, now, 2).length, 2);
});

test('workflow runs are runs even when no card points at them', () => {
  const state = {
    tickets: [{ executionSessionId: 's-card-run' }],
    sessions: [{ id: 's-discovery', workflowRunId: 'run-1' }, { id: 's-old-run', workflowRunId: 'run-0' }, { id: 's-mine' }],
    conversations: [chat('discovery', at(0)), chat('old-run', at(0)), chat('card-run', at(0)), chat('mine', at(0))],
  };
  assert.deepEqual([...runSessionIds(state)].sort(), ['s-card-run', 's-discovery', 's-old-run']);
  assert.deepEqual(recentChats(state, now).map((c) => c.id), ['mine']);
});
