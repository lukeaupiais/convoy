import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
globalThis.linkCommands = [];
const runtime =
  'export const command = async (action, input) => { globalThis.linkCommands.push({ action, input }); return { result: {} }; };';
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/chat/ticket-from-message.ts', import.meta.url),
      'utf8',
    ),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  )
  .outputText.replace("'../../shared/api/runtime'", `'${url(runtime)}'`);
const { ticketDraftFromMessage, linkTicketToChat } = await import(url(js));

test('a message heading becomes the ticket title and the rest its description', () => {
  assert.deepEqual(ticketDraftFromMessage('## Return the failed `rule`\n\nThe API knows it.\n'), {
    title: 'Return the failed rule',
    description: 'The API knows it.',
  });
});

test('a one-line message is both the title and the description', () => {
  assert.deepEqual(ticketDraftFromMessage('- Rate-limit login attempts'), {
    title: 'Rate-limit login attempts',
    description: '- Rate-limit login attempts',
  });
});

test('a long first line is cut at a word and the whole message is kept', () => {
  const text = `${'word '.repeat(40)}end`;
  const draft = ticketDraftFromMessage(text);
  assert.ok(draft.title.length <= 120);
  assert.match(draft.title, /word…$/);
  assert.equal(draft.description, text);
});

test('linking takes the chat, then links the ticket to it', async () => {
  await linkTicketToChat('chat-1', 5);
  assert.deepEqual(
    globalThis.linkCommands.map(({ action }) => action),
    ['claim', 'linkTicket'],
  );
  assert.deepEqual(globalThis.linkCommands[1].input, { sessionId: 'chat-1', ticketId: 5 });
});
