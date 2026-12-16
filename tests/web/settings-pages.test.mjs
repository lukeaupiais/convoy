import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/app/settings-pages.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { settingsPages, isSettingsPage } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('the one Settings entry covers every former settings link', () => {
  assert.deepEqual(
    settingsPages.map(([id]) => id),
    [
      'Project settings',
      'Project work types',
      'Project boards',
      'Project agents',
      'Project secrets',
      'Project production',
      'Memory',
      'Agents',
      'Providers',
      'Environments',
      'Integrations',
      'Plugins',
      'AI apps',
      'Notifications',
    ],
  );
  assert.equal(isSettingsPage('Environments'), true);
  assert.equal(isSettingsPage('Project board'), false);
});
