import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/time.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { formatDateTime } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('dates use one short form without seconds', () => {
  const at = '2026-11-28T20:20:45Z';
  assert.equal(
    formatDateTime(at),
    new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
  );
  assert.equal(formatDateTime(Date.parse(at)), formatDateTime(at));
  assert.doesNotMatch(formatDateTime(at), /:45/);
});

test('missing or unreadable values pass through', () => {
  assert.equal(formatDateTime(undefined), '');
  assert.equal(formatDateTime(''), '');
  assert.equal(formatDateTime('soon'), 'soon');
});
