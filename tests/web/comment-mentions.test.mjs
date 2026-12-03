import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/mentions.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { mentionQuery, mentionCandidates, insertMention, editableComment, storedComment } =
  await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('a mention query starts at an @ after a space or the start', () => {
  assert.deepEqual(mentionQuery('Looks good. @sa', 15), { start: 12, query: 'sa' });
  assert.deepEqual(mentionQuery('@', 1), { start: 0, query: '' });
  assert.equal(mentionQuery('mail kim@example', 16), null);
  assert.equal(mentionQuery('@sam done', 9), null);
});

test('suggestions put the assignee and reviewer first and leave out yourself', () => {
  const members = [
    { userId: 'sara', displayName: 'Sara Lind' },
    { userId: 'sam', displayName: 'Sam' },
    { userId: 'luke', displayName: 'Luke' },
    { userId: 'kim', displayName: 'Kim' },
  ];
  const ids = { assigneeId: 'sam', reviewerId: 'luke', currentUserId: 'kim' };
  assert.deepEqual(
    mentionCandidates(members, ids, 'sa').map((value) => [value.name, value.role]),
    [['Sam', 'Assignee'], ['Sara Lind', 'Member']],
  );
  assert.deepEqual(mentionCandidates(members, ids, 'lind').map((value) => value.userId), ['sara']);
  assert.equal(mentionCandidates(members, ids, 'kim').length, 0);
});

test('picking a person replaces the query and keeps the rest of the text', () => {
  assert.deepEqual(insertMention('Hi @sa thanks', 3, 6, 'Sam'), { text: 'Hi @Sam thanks', caret: 8 });
});

test('the box shows @Name and stores mentions only for names still in the text', () => {
  const body = '@[Sara Lind](user:sara) and @[Sam](user:sam), see #42';
  const { text, picked } = editableComment(body);
  assert.equal(text, '@Sara Lind and @Sam, see #42');
  assert.equal(storedComment(text, picked), body);
  assert.equal(storedComment('@Samuel and @Sam', picked), '@Samuel and @[Sam](user:sam)');
  assert.equal(storedComment('no people', []), 'no people');
});
