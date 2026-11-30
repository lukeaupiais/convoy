import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const stubs = {
  '../../shared/api/runtime': 'export const command = async () => ({ result: {} });',
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
  '../../shared/lib/number':
    'export const countLabel = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;',
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/integrations/ExtensionSettings.tsx', import.meta.url),
      'utf8',
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  )
  .outputText.replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(/from ['"](\.\.?\/[^'"]+)['"]/g, (match, path) =>
    path in stubs ? `from '${url(stubs[path])}'` : match,
  );
const { ExtensionSettings } = await import(url(js));
const render = (extensions) =>
  renderToStaticMarkup(
    createElement(ExtensionSettings, { state: { capabilities: { extensions } } }),
  );

test('plugins and MCP says when nothing is added and that Convoy does not install them', () => {
  const html = render([]);
  assert.match(html, /None added yet\./);
  assert.match(html, /Convoy doesn’t install them for you\./);
  assert.doesNotMatch(html, /Manifest JSON/);
});

test('each extension shows its kind, tool count, version and tools', () => {
  const html = render([
    {
      id: 'github',
      revision: 2,
      kind: 'mcp',
      execution: { location: 'runner', adapter: 'mcp-stdio' },
      tools: [
        { id: 't1', name: 'search_issues', description: 'Search issues' },
        { id: 't2', name: 'create_issue', description: 'Open an issue' },
      ],
    },
    {
      id: 'lint',
      revision: 1,
      kind: 'plugin',
      execution: { location: 'runner', adapter: 'process' },
      tools: [{ id: 't3', name: 'lint', description: 'Run the linter' }],
    },
  ]);
  assert.match(html, /<strong>github<\/strong> · MCP server · 2 tools/);
  assert.match(html, /<strong>lint<\/strong> · Plugin · 1 tool</);
  assert.match(html, /Version 2 · Runs with mcp-stdio/);
  assert.match(html, /<strong>search_issues<\/strong> — Search issues/);
  assert.doesNotMatch(html, /None added yet/);
});
