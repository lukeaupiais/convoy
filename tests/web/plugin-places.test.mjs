import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const imports = {
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  '../../shared/lib/number': stub(
    'export const countLabel = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;',
  ),
};
const source = await readFile(new URL('../../apps/web/src/features/integrations/PluginPlaces.tsx', import.meta.url), 'utf8');
const js = ts
  .transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } })
  .outputText.replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name] ? `from '${imports[name]}'` : name.startsWith('react') ? `from '${import.meta.resolve(name)}'` : match,
  );
const { PluginPlaces, pluginPlaces } = await import(stub(js));

const deepthought = {
  id: 'p1',
  name: 'deepthought',
  enabled: true,
  skills: ['explore-system'],
  commands: [],
  agents: [],
  mcpServers: ['graph'],
  hooks: [],
  mcpTools: { graph: { tools: [{ name: 'callers' }, { name: 'impact' }] } },
  surfaces: { ticket: { server: 'graph', tool: 'impact', title: 'Impact' } },
  code: {
    views: [{ id: 'system', title: 'System' }],
    commands: [{ id: 'callers', title: 'Show callers' }],
    languageServers: [{ name: 'graph', extensionToLanguage: { '.py': 'python', '.ts': 'typescript' } }],
  },
  places: { code: false },
};

test('a plugin page lists only the places the plugin adds to, in plain words', () => {
  assert.deepEqual(pluginPlaces(deepthought), [
    { place: 'agents', label: 'Agents and chats', what: '2 tools · 1 skill' },
    { place: 'ticket', label: 'Tickets', what: '“Impact” panel on each ticket' },
    { place: 'code', label: 'Code', what: 'System view · 1 command · language server for .py .ts' },
  ]);
});

test('each place has its own switch, and a place turned off shows off', () => {
  const html = renderToStaticMarkup(createElement(PluginPlaces, { plugin: deepthought, onRun: async () => {} }));
  assert.match(html, /Where it shows up in Convoy/);
  assert.match(html, /aria-checked="true" aria-label="Tickets on"/);
  assert.match(html, /aria-checked="false" aria-label="Code on"/);
  assert.doesNotMatch(html, /Workflow runs/);
});
