import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const imports = {
  '../../shared/api/runtime': stub(
    'export const owns = () => true; export const command = async () => ({});',
  ),
  './workflow-actions': stub(
    'export const ticketWorkflowActions = () => ({ pause: () => {}, cancel: () => {} });',
  ),
  './ticket-menu-state': stub(
    'export const ticketNeedsRecovery = (state) => Boolean(state.needsRecovery);',
  ),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
};
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/tickets/TicketMenuActions.tsx', import.meta.url),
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
  .outputText.replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { TicketMenuActions } = await import(stub(js));

const ticket = { id: 't1' };
const render = (props) =>
  renderToStaticMarkup(
    createElement(TicketMenuActions, {
      state: {},
      ticket,
      onExecutionDetails: () => {},
      onRecovery: () => {},
      ...props,
    }),
  );
const items = (html) => [...html.matchAll(/role="menuitem"[^>]*>([^<]+)</g)].map((m) => m[1]);

test('a ticket without a run only offers its run details', () => {
  assert.deepEqual(items(render({})), ['Run details']);
});

test('an active run can be paused or cancelled', () => {
  const session = { id: 's1', flow: { instance: 'run-1', status: 'running' } };
  assert.deepEqual(items(render({ session })), ['Run details', 'Pause run', 'Cancel run']);
});

test('a paused run can be cancelled but not paused again', () => {
  const session = { id: 's1', flow: { instance: 'run-1', status: 'paused' } };
  assert.deepEqual(items(render({ session })), ['Run details', 'Cancel run']);
});

test('a finished run offers neither', () => {
  for (const status of ['completed', 'cancelled']) {
    const session = { id: 's1', flow: { instance: 'run-1', status } };
    assert.deepEqual(items(render({ session })), ['Run details']);
  }
});

test('a run that needs recovery links to its recovery details', () => {
  const session = { id: 's1', flow: { instance: 'run-1', status: 'cancelled' } };
  assert.deepEqual(items(render({ session, state: { needsRecovery: true } })), [
    'Run details',
    'Open recovery details',
  ]);
});

test('run controls are disabled while Convoy is unavailable', () => {
  const session = { id: 's1', flow: { instance: 'run-1', status: 'running' } };
  const html = render({ session, runtimeAvailable: false });
  assert.equal((html.match(/disabled=""/g) ?? []).length, 2);
});
