import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const source = await readFile(
  new URL('../../apps/web/src/features/sessions/inbox-context.ts', import.meta.url),
  'utf8',
);
const js = ts
  .transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  .outputText.replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/tool-names['"]/,
    `from '${url('export const toolName = (tool) => `[${tool}]`;')}'`,
  );
const { lastMessage, recentSteps } = await import(url(js));

const call = (callId, tool, args, isError) => [
  { type: 'tool_requested', callId, tool, args },
  { type: 'tool_result', callId, isError },
];

test('the preview quotes what the agent last said', () => {
  const events = [
    { type: 'assistant', text: 'First' },
    { type: 'user', text: 'Go on' },
    { type: 'assistant', text: '  Second  ' },
    { type: 'assistant', text: ' ' },
  ];
  assert.equal(lastMessage(events), 'Second');
  assert.equal(lastMessage([]), undefined);
});

test('the last few steps name the tool and what it worked on', () => {
  const events = [
    ...call('a', 'read_file', { path: 'a.ts' }),
    ...call('b', 'apply_patch', { path: 'b.ts' }),
    ...call('c', 'request_input', { message: 'Which?' }),
    ...call('d', 'shell', { command: 'npm test' }, true),
    ...call('e', 'list_work', {}),
  ];
  assert.deepEqual(recentSteps(events), [
    { name: '[apply_patch]', detail: 'b.ts', ok: true },
    { name: '[shell]', detail: 'npm test', ok: false },
    { name: '[list_work]', ok: true },
  ]);
});
