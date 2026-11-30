import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const keys = (text) => new Set([...text.matchAll(/^ {2}([a-z_]+): '/gm)].map((m) => m[1]));
const registry = await source('../../apps/daemon/src/modules/library/tool-registry.mjs');
const tools = [...new Set([...registry.matchAll(/name: '([a-z_]+)'/g)].map((m) => m[1]))];
const names = keys(await source('../../apps/web/src/shared/lib/tool-names.ts'));
const briefs = keys(await source('../../apps/web/src/features/library/ToolLibrary.tsx'));

test('every agent tool has a short name and a plain description', () => {
  assert.ok(tools.length > 20);
  assert.deepEqual(
    tools.filter((tool) => !names.has(tool)),
    [],
    'tools without a name in shared/lib/tool-names.ts',
  );
  assert.deepEqual(
    tools.filter((tool) => !briefs.has(tool)),
    [],
    'tools without a brief in features/library/ToolLibrary.tsx',
  );
});
