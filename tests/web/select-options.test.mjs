import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/shared/ui/select-options.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { visibleOptions, latestVersionsFirst, groupHeading } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const option = (value, older = false, description) => ({
  value,
  label: value,
  description,
  older,
  disabled: false,
});

test('older versions stay hidden unless shown, searched or selected', () => {
  const options = [option('Review v3'), option('Review v2', true), option('Review v1', true)];
  assert.deepEqual(
    visibleOptions(options, '', false, '').map((o) => o.value),
    ['Review v3'],
  );
  assert.equal(visibleOptions(options, '', true, '').length, 3);
  assert.equal(visibleOptions(options, 'v1', false, '').length, 1);
  assert.deepEqual(
    visibleOptions(options, '', false, 'Review v1').map((o) => o.value),
    ['Review v3', 'Review v1'],
  );
});

test('search matches the description too', () => {
  const options = [option('Default', false, '3 skills · 2 tools'), option('Empty')];
  assert.deepEqual(
    visibleOptions(options, 'skills', false, '').map((o) => o.value),
    ['Default'],
  );
});

test('each item lists its latest version first and older versions last', () => {
  const ranked = latestVersionsFirst([
    { id: 'a', version: 1 },
    { id: 'b', version: 1 },
    { id: 'a', version: 3 },
    { id: 'a', version: 2 },
  ]);
  assert.deepEqual(
    ranked.map((item) => `${item.id}${item.version}${item.older ? ' older' : ''}`),
    ['b1', 'a3', 'a2 older', 'a1 older'],
  );
});

test('a group heading shows once, above the first option of each group', () => {
  const options = [
    { ...option('Unassigned') },
    { ...option('Luke'), group: 'People' },
    { ...option('Maya'), group: 'People' },
    { ...option('Claude Code'), group: 'Agents' },
  ];
  assert.deepEqual(
    options.map((_, index) => groupHeading(options, index)),
    [undefined, 'People', undefined, 'Agents'],
  );
});
