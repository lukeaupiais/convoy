import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/chat/AgentRunBar.tsx', import.meta.url),
  'utf8',
);
const reviewReachedJs = ts.transpileModule(
  await readFile(
    new URL('../../apps/web/src/shared/lib/review-reached.ts', import.meta.url),
    'utf8',
  ),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const compiled = ts
  .transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  .outputText.replace(
    /from '(react(?:\/jsx-runtime)?|lucide-react)'/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(
    /from "(react(?:\/jsx-runtime)?|lucide-react)"/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/number['"]/,
    `from 'data:text/javascript;base64,${Buffer.from('export const countLabel = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;').toString('base64')}'`,
  )
  .replace(
    /from ['"]\.\/agent-name['"]/,
    `from 'data:text/javascript;base64,${Buffer.from(
      ts.transpileModule(
        await readFile(
          new URL('../../apps/web/src/features/chat/agent-name.ts', import.meta.url),
          'utf8',
        ),
        { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
      ).outputText,
    ).toString('base64')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/review-reached['"]/,
    `from 'data:text/javascript;base64,${Buffer.from(reviewReachedJs).toString('base64')}'`,
  );
const { AgentRunBar } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

const session = {
  id: 'session',
  events: [],
  checks: [],
  workspace: { path: '/workspace', branch: 'convoy/change' },
};
function render(overrides = {}) {
  return renderToStaticMarkup(
    createElement(AgentRunBar, {
      session,
      state: { runners: [], environments: [] },
      tools: [],
      status: 'Ready',
      running: false,
      stopping: false,
      working: false,
      compact: true,
      showStatus: false,
      onStop() {},
      onReview() {},
      ...overrides,
    }),
  );
}

test('idle compact header omits status, Stop, and speculative Review', () => {
  const html = render();
  assert.doesNotMatch(html, /role="status"|aria-label="Stop"|aria-label="Review changes"/);
});

test('compact Review appears for recorded tracked or untracked changes', () => {
  for (const review of [
    { status: '', diff: 'diff --git a/file b/file', truncated: false },
    { status: '?? new-file', diff: '', truncated: false },
  ]) {
    assert.match(render({ session: { ...session, review } }), /aria-label="Review changes"/);
  }
  assert.doesNotMatch(
    render({
      session: {
        ...session,
        review: { status: ' \n', diff: '', truncated: false },
      },
    }),
    /aria-label="Review changes"/,
  );
});

test('active work hides Review and keeps an accessible status; Stop lives in the composer', () => {
  const html = render({
    session: { ...session, review: { status: ' M file', diff: 'diff', truncated: false } },
    running: true,
    showStatus: true,
    status: 'Approval needed',
  });
  assert.match(html, /role="status" aria-label="Approval needed"/);
  assert.doesNotMatch(html, /aria-label="Stop"|aria-label="Review changes"/);
  // The full run bar in chat settings still offers Stop.
  assert.match(
    render({ compact: false, running: true, stopping: true }),
    /disabled="" aria-label="Stopping"/,
  );
});

test('settings retain workspace inspection even before change evidence exists', () => {
  assert.match(render({ compact: false, showStatus: true }), /aria-label="Review changes"/);
});

test('a ticket run is signed with the agent assigned to the ticket', async () => {
  const { agentName } = await import(
    `data:text/javascript;base64,${Buffer.from(
      ts.transpileModule(
        await readFile(
          new URL('../../apps/web/src/features/chat/agent-name.ts', import.meta.url),
          'utf8',
        ),
        { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
      ).outputText,
    ).toString('base64')}`
  );
  const tickets = [
    { id: 1, executionSessionId: 'run', assignee: { kind: 'agent', name: 'Pi' } },
    { id: 2, executionSessionId: 'mine', assignee: { kind: 'user', id: 'u1' } },
  ];
  assert.equal(agentName({ tickets }, 'run'), 'Pi');
  assert.equal(agentName({ tickets }, 'mine'), 'Convoy');
  assert.equal(agentName({ tickets }, 'chat'), 'Convoy');
  assert.equal(agentName(null, 'run'), 'Convoy');
});

test('a workflow run offers Review only once it finished or reached its last review step', async () => {
  const { reviewReached } = await import(
    `data:text/javascript;base64,${Buffer.from(reviewReachedJs).toString('base64')}`
  );
  const workflow = {
    nodes: [
      { id: 'build', kind: 'agent' },
      { id: 'verify', kind: 'check' },
      { id: 'review', kind: 'human' },
    ],
  };
  assert.equal(reviewReached({}), true);
  assert.equal(reviewReached({ workflow, flow: { nodeId: 'build', status: 'failed' } }), false);
  assert.equal(
    reviewReached({
      workflow,
      flow: {
        nodeId: 'verify',
        status: 'failed',
        history: [{ nodeId: 'build', outcome: 'success' }],
      },
    }),
    false,
  );
  assert.equal(
    reviewReached({ workflow, flow: { nodeId: 'review', status: 'waiting_gate' } }),
    true,
  );
  assert.equal(
    reviewReached({
      workflow,
      flow: {
        nodeId: 'build',
        status: 'running',
        history: [{ nodeId: 'review', outcome: 'changes_requested' }],
      },
    }),
    true,
  );
  assert.equal(reviewReached({ workflow, flow: { nodeId: 'build', status: 'completed' } }), true);
});
