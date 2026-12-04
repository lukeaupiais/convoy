import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/code/line-endings.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText;
const { fromDisk, toDisk } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

test('a CRLF file opens with the editor’s line breaks, unedited, and saves with its own', () => {
  const opened = fromDisk('one\r\ntwo\r\n');
  assert.deepEqual(opened, { text: 'one\ntwo\n', eol: 'CRLF' });
  assert.equal(toDisk(opened.text, opened.eol), 'one\r\ntwo\r\n');
  assert.equal(toDisk('one\nthree\n', 'CRLF'), 'one\r\nthree\r\n');
});

test('an LF file is left as it is', () => {
  assert.deepEqual(fromDisk('one\ntwo'), { text: 'one\ntwo', eol: 'LF' });
  assert.equal(toDisk('one\ntwo', 'LF'), 'one\ntwo');
});

test('a file with both line endings keeps the one most of its lines use', () => {
  assert.equal(fromDisk('a\r\nb\r\nc\n').eol, 'CRLF');
  assert.equal(fromDisk('a\nb\nc\r\n').eol, 'LF');
  assert.equal(fromDisk('a\nb\nc\r\n').text, 'a\nb\nc\n');
});
