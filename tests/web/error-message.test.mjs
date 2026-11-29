import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/lib/error.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { errorMessage } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('a request that never reached Convoy gets a plain message in every browser', () => {
  for (const message of [
    'Failed to fetch',
    'NetworkError when attempting to fetch resource.',
    'Load failed',
  ])
    assert.match(errorMessage(new TypeError(message)), /Couldn’t reach Convoy/);
});

test('other errors keep their own message, and non-errors use the fallback', () => {
  assert.equal(errorMessage(new Error('Column Done is full.')), 'Column Done is full.');
  assert.equal(errorMessage(new TypeError('x is undefined')), 'x is undefined');
  assert.equal(errorMessage('nope'), 'Something went wrong. Try again.');
  assert.equal(errorMessage(new Error(''), 'Could not stop terminal.'), 'Could not stop terminal.');
});
