import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
globalThis.chatCommands = [];
const stubs = {
  '../../shared/api/runtime':
    'export const command = async (action, input) => { globalThis.chatCommands.push({ action, input }); return { result: { id: "chat-new" } }; };',
  '../../shared/lib/browser': 'export const newId = () => "request";',
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/chat/start-chat.ts', import.meta.url),
      'utf8',
    ),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  )
  .outputText.replace(/(from )?['"](\.\.?\/[^'"]+)['"]/g, (match, from, path) =>
    path in stubs ? `${from ?? ''}'${url(stubs[path])}'` : match,
  );
const { startChat } = await import(url(js));

const state = (conversations = [], sessions = []) => ({
  projects: [
    { id: 'p', name: 'Convoy' },
    { id: 'q', name: 'Other' },
  ],
  conversations,
  sessions,
});

test('New chat starts straight away in the current project, with its default workspace', async () => {
  globalThis.chatCommands = [];
  assert.equal(await startChat(state(), 'q'), 'chat-new');
  assert.deepEqual(globalThis.chatCommands, [
    {
      action: 'createConversation',
      input: { projectId: 'q', placement: { mode: 'inherit' }, requestId: 'request' },
    },
  ]);
});

test('an untouched new chat in the project is reused instead of making another', async () => {
  globalThis.chatCommands = [];
  const blank = {
    id: 'chat-blank',
    sessionId: 's1',
    title: 'New chat',
    projectId: 'p',
    linkedTicketIds: [],
  };
  const used = { ...blank, id: 'chat-used', sessionId: 's2', title: 'Fix login' };
  const sessions = [
    { id: 's1', status: 'idle' },
    { id: 's2', status: 'idle' },
  ];
  assert.equal(await startChat(state([used, blank], sessions), 'p'), 'chat-blank');
  assert.equal(await startChat(state([used, blank], sessions), 'q'), 'chat-new');
  assert.equal(globalThis.chatCommands.length, 1);
});
