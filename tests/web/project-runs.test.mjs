import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function compile(file) {
  return ts.transpileModule(
    await readFile(
      new URL(`../../apps/web/src/features/workflows/${file}`, import.meta.url),
      'utf8',
    ),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
}
const runState = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(await readFile(new URL('../../apps/web/src/shared/lib/run-state.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString('base64')}`;
const url = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const compiled = (await compile('project-runs.ts')).replace(
  "from './workflow-runs'",
  `from '${url(
    (await compile('workflow-runs.ts')).replace("'../../shared/lib/run-state'", `'${runState}'`),
  )}'`,
);
const { projectRuns } = await import(url(compiled));

const run = (id, status, extra = {}) => ({
  id,
  projectId: 'p',
  workflowId: 'review',
  workflowVersion: 1,
  independent: true,
  status,
  startedAt: '2026-11-28T10:00:00Z',
  history: [],
  lease: null,
  ...extra,
});
const state = (runs, extra = {}) => ({
  workflows: [{ id: 'review', version: 1, name: 'Code review' }],
  tickets: [{ id: 16, title: 'Fix the login', projectId: 'p' }],
  workflowRuns: runs,
  ...extra,
});

test('runs that need you come first, then the most recently changed', () => {
  const rows = projectRuns(
    state([
      run('done', 'completed', { updatedAt: '2026-11-28T12:00:00Z' }),
      run('running', 'running', { updatedAt: '2026-11-28T11:00:00Z' }),
      run('gate', 'waiting_gate', { updatedAt: '2026-11-28T09:00:00Z' }),
      run('failed', 'failed', { updatedAt: '2026-11-28T08:00:00Z' }),
      run('elsewhere', 'other-project', { projectId: 'q' }),
    ]),
    'p',
  );
  assert.deepEqual(
    rows.map((row) => [row.run.id, row.needsYou, row.status]),
    [
      ['gate', true, 'Needs you'],
      ['failed', true, 'Failed'],
      ['done', false, 'Done'],
      ['running', false, 'Working'],
    ],
  );
  assert.equal(rows[0].name, 'Code review');
});

test('a decision someone else makes does not need you; an uncertain effect does', () => {
  const rows = projectRuns(
    state(
      [
        run('theirs', 'waiting_gate', { humanTaskReviewerEligible: false }),
        run('effect', 'running'),
      ],
      { workflowEffects: [{ effectKey: 'effect:n:1', status: 'blocked', operation: 'post' }] },
    ),
    'p',
  );
  assert.deepEqual(
    rows.map((row) => [row.run.id, row.needsYou, row.status]),
    [
      ['effect', true, 'Failed'],
      ['theirs', false, 'Waiting for review'],
    ],
  );
});

test('a ticket run opens its ticket; a standalone run opens the run', () => {
  const rows = projectRuns(
    state([
      run('ticket', 'running', { independent: false, activeTicketId: 16 }),
      run('standalone', 'running', { activeTicketId: 16 }),
    ]),
    'p',
  );
  assert.deepEqual(rows.find((row) => row.run.id === 'ticket').target, { kind: 'ticket', id: 16 });
  assert.deepEqual(rows.find((row) => row.run.id === 'standalone').target, {
    kind: 'run',
    id: 'standalone',
  });
  assert.deepEqual(rows[0].ticket, { id: 16, title: 'Fix the login' });
});

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const tsx = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/workflows/ProjectRuns.tsx', import.meta.url),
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
  .outputText.replace(/import ['"]\.\/project-runs\.css['"];\n/, '')
  .replace(/from ['"]\.\/project-runs['"]/, `from '${url(compiled)}'`)
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/time['"]/,
    `from '${url('export const formatDateTime = (at) => at;')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/ui\/RunWord['"]/,
    `from '${url('export const RunWord = ({ word }) => word;')}'`,
  )
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { ProjectRuns } = await import(url(tsx));
const render = (runs) =>
  renderToStaticMarkup(
    createElement(ProjectRuns, { state: state(runs), projectId: 'p', onOpen() {} }),
  );

test('the Runs tab says how to start a run when there are none', () => {
  assert.match(render([]), /No runs in this project yet\. Open a ticket and choose Start workflow/);
});

test('the Runs tab names its groups by whether anything needs you', () => {
  const onlyOthers = render([run('done', 'completed')]);
  assert.match(onlyOthers, /<h2>Runs <span>1<\/span><\/h2>/);
  assert.doesNotMatch(onlyOthers, /Needs you|Other runs/);
  const both = render([
    run('done', 'completed', { independent: false, activeTicketId: 16 }),
    run('gate', 'waiting_gate'),
  ]);
  assert.match(
    both,
    /<h2>Needs you <span>1<\/span><\/h2>[\s\S]*<h2>Other runs <span>1<\/span><\/h2>/,
  );
  assert.match(both, /CVY-16 Fix the login/);
  assert.match(both, /No ticket/);
});
