import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const source = await readFile(
  new URL('../../apps/web/src/features/chat/ChatAttachments.tsx', import.meta.url),
  'utf8',
);
const imports = {
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  '../../shared/ui/useDetailsPopover': stub('export const useDetailsPopover = () => ({});'),
  '../workflows': stub('export const WorkflowArtifactContent = () => null;'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/lib/number': stub(
    ts.transpileModule(
      await readFile(new URL('../../apps/web/src/shared/lib/number.ts', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
    ).outputText,
  ),
};
const js = ts
  .transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  .outputText.replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : ['react', 'react/jsx-runtime', 'lucide-react'].includes(name)
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { AttachmentList } = await import(stub(js));

const file = (id, extra = {}) => ({
  id,
  name: 'notes.md',
  mime: 'text/markdown',
  size: 2048,
  hash: 'a1b2c3',
  ...extra,
});
const render = (files, remove) =>
  renderToStaticMarkup(createElement(AttachmentList, { sessionId: 's1', files, remove }));

test('an uploaded file shows its name and size', () => {
  const html = render([file('f1')]);
  assert.match(html, /<strong>notes\.md<\/strong><small>2 KB<\/small>/);
  assert.match(html, /aria-label="Message attachments"/);
});

test('a workspace copy names its path, not the runner it came from', () => {
  const html = render([
    file('f2', { name: 'app.ts', source: { path: 'src/app.ts', runnerId: 'run_8f2' } }),
  ]);
  assert.match(html, /<strong>@src\/app\.ts<\/strong><small>Copy of workspace file · 2 KB/);
  assert.match(html, /title="Copy of src\/app\.ts from the workspace"/);
  assert.doesNotMatch(html, /run_8f2/);
});

test('files waiting to be sent can be removed by name', () => {
  const html = render([file('f1')], () => {});
  assert.match(html, /aria-label="Files to attach"/);
  assert.match(html, /aria-label="Remove notes\.md"/);
});
