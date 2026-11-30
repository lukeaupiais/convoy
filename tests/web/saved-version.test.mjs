import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const load = async (path) =>
  ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const time = url(await load('../../apps/web/src/shared/lib/time.ts'));
const { savedVersionLabel } = await import(
  url(
    (await load('../../apps/web/src/shared/lib/saved-version.ts')).replace(
      "from './time'",
      `from '${time}'`,
    ),
  )
);
const { formatDateTime } = await import(time);

test('a saved version reads as its name and when it was saved', () => {
  const capturedAt = '2026-11-28T20:20:00.000Z';
  assert.equal(
    savedVersionLabel({ name: 'review', capturedAt }),
    `review · saved ${formatDateTime(capturedAt)}`,
  );
});

test('a saved version that no longer exists says so', () => {
  assert.equal(savedVersionLabel(undefined), 'Unavailable saved version');
});
