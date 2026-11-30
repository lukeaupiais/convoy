import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const stubs = {
  '../../shared/ui/Select': `import { jsx } from '${import.meta.resolve('react/jsx-runtime')}';
    export const Select = (props) => jsx('select', props);`,
  '../../shared/api/runtime': 'export const command = async () => ({ result: {} });',
  '../../shared/lib/browser':
    'export const copyText = async () => {}; export const newId = () => "id";',
  './chat-workspace-context.css': '',
  '../../shared/ui/useDetailsPopover': 'export const useDetailsPopover = () => null;',
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
  '../../shared/ui/useTransient': `import { useState } from '${import.meta.resolve('react')}'; export const useTransient = () => useState();`,
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/chat/ChatWorkspaceContext.tsx', import.meta.url),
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
    /from ['"](react\/jsx-runtime|react|lucide-react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(/(from )?['"](\.\.?\/[^'"]+)['"]/g, (match, from, path) =>
    path in stubs ? `${from ?? ''}'${url(stubs[path])}'` : match,
  );
const { ChatWorkspaceContext, NewChatDialog } = await import(url(js));

const state = (extra = {}) => ({
  projects: [{ id: 'p', name: 'Convoy', placement: { mode: 'pinned', runnerId: 'r' } }],
  runners: [
    {
      id: 'r',
      name: 'convoy',
      repository: '/repo/convoy',
      environmentId: 'e',
      enabled: true,
      online: true,
      projectIds: ['p'],
      capabilities: { terminal: true },
    },
  ],
  environments: [{ id: 'e', name: 'My laptop', kind: 'local', enabled: true }],
  runnerPools: [],
  ...extra,
});
const context = (session, extra) =>
  renderToStaticMarkup(
    createElement(ChatWorkspaceContext, {
      session: { id: 's1', status: 'idle', ...session },
      state: state(extra),
    }),
  );

test('a chat without a project says it only replies in text', () => {
  const html = context({});
  assert.match(html, /No project/);
  assert.match(html, /Text replies only/);
  assert.match(html, /npm run attach -- s1/);
  assert.doesNotMatch(html, /Open in a terminal/);
});

test('a project chat names its workspace and branch once one exists', () => {
  const before = context({ projectId: 'p', placement: { mode: 'inherit' } });
  assert.match(before, /Workspace on first message/);
  assert.match(before, /Local/);
  const after = context({
    projectId: 'p',
    placement: { mode: 'inherit' },
    workspace: { branch: 'convoy/s1', path: '/work/s1' },
  });
  assert.match(after, /convoy\/s1/);
  assert.match(after, /\/work\/s1/);
  assert.match(after, /Open in a terminal/);
});

test('queued, preparing, failed and lost chats explain what is happening', () => {
  assert.match(
    context({ status: 'queued', queueReason: 'No free slot.' }),
    /Queued · waiting for capacity[\s\S]*No free slot\./,
  );
  assert.match(context({ assignment: { state: 'reserved' } }), /Preparing workspace…/);
  assert.match(context({ status: 'failed' }), /Run failed · see details[\s\S]*choose Resume/);
  assert.match(
    context({ assignment: { state: 'uncertain', message: 'Lost contact.' } }),
    /Workspace needs a check[\s\S]*Lost contact\.[\s\S]*Chat settings/,
  );
});

test('the new chat dialog starts in the current project and lists its repositories', () => {
  const html = renderToStaticMarkup(
    createElement(NewChatDialog, { state: state(), projectId: 'p', close() {}, created() {} }),
  );
  assert.match(html, /Project default/);
  assert.match(html, /My laptop · convoy/);
  assert.match(html, /An isolated workspace is prepared with your first message\./);
  const plain = renderToStaticMarkup(
    createElement(NewChatDialog, { state: state(), close() {}, created() {} }),
  );
  assert.match(plain, /Just a chat\. No ticket required\./);
  assert.doesNotMatch(plain, /Chat workspace/);
});
