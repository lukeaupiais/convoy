import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/chat/composer-tokens.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText;
const { mentionToken, skillToken, keptMentions } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('the @word at the caret opens the mention menu', () => {
  assert.deepEqual(mentionToken('Look at @log', 12), { start: 8, end: 12, query: 'log', trigger: '@' });
  assert.deepEqual(mentionToken('@', 1), { start: 0, end: 1, query: '', trigger: '@' });
  assert.equal(mentionToken('mail me@example.com', 19), undefined);
  assert.equal(mentionToken('@log in', 7), undefined);
  assert.deepEqual(mentionToken('@log in', 4), { start: 0, end: 4, query: 'log', trigger: '@' });
});

test('only mentions still in the text are sent, each once', () => {
  const picked = [
    { kind: 'ticket', id: '4', label: 'A', text: '@CVY-4' },
    { kind: 'ticket', id: '41', label: 'B', text: '@CVY-41' },
    { kind: 'file', id: 'src/a.ts', label: 'a.ts', text: '@src/a.ts' },
    { kind: 'file', id: 'src/a.ts', label: 'a.ts', text: '@src/a.ts' },
  ];
  assert.deepEqual(keptMentions('See @CVY-41 and @src/a.ts', picked), [
    { kind: 'ticket', id: '41', label: 'B' },
    { kind: 'file', id: 'src/a.ts', label: 'a.ts' },
  ]);
});

test('a / at the start of the message opens the skills menu', () => {
  assert.deepEqual(skillToken('/rel', 4), { start: 0, end: 4, query: 'rel', trigger: '/' });
  assert.equal(skillToken('/release-notes now', 18), undefined);
  assert.equal(skillToken('see /rel', 8), undefined);
  assert.equal(skillToken('/etc/hosts', 10), undefined);
});
