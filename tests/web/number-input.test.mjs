import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/number.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { parseWhole, clampWhole, countLabel, fileSize } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('partly typed numbers below the minimum are not reported yet', () => {
  assert.equal(parseWhole('3', 60, 600), undefined);
  assert.equal(parseWhole('30', 60, 600), undefined);
  assert.equal(parseWhole('300', 60, 600), 300);
  assert.equal(parseWhole('', 1, 100), undefined);
  assert.equal(parseWhole('1.5', 1, 100), undefined);
});

test('leaving the field brings the value into range', () => {
  assert.equal(clampWhole('3', 60, 600), 60);
  assert.equal(clampWhole('9000', 60, 600), 600);
  assert.equal(clampWhole('', 1, 100), 1);
  assert.equal(clampWhole('12', 1, 28), 12);
});

test('counts use the singular for one', () => {
  assert.equal(countLabel(1, 'tool'), '1 tool');
  assert.equal(countLabel(0, 'tool'), '0 tools');
  assert.equal(countLabel(2, 'match', 'matches'), '2 matches');
  assert.equal(countLabel(1204, 'character'), `${(1204).toLocaleString()} characters`);
});

test('file sizes read in bytes, kilobytes or megabytes', () => {
  assert.equal(fileSize(512), '512 B');
  assert.equal(fileSize(2048), '2 KB');
  assert.equal(fileSize(1.5 * 1024 * 1024), '1.5 MB');
});
