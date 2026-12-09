import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/tickets/my-work.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { myWork } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

const projects = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Beta' },
];
const ticket = (id, projectId, extra) => ({ id, projectId, status: 'In progress', ...extra });

test('my open assigned and review tickets, grouped by project', () => {
  const tickets = [
    ticket(1, 'a', { assignee: { kind: 'user', id: 'luke' } }),
    ticket(2, 'a', { assignee: { kind: 'user', id: 'luke' }, status: 'Done' }),
    ticket(3, 'b', { assignee: { kind: 'agent', name: 'Codex' }, reviewerId: 'luke' }),
    ticket(4, 'b', { assignee: { kind: 'user', id: 'sam' } }),
  ];
  assert.deepEqual(
    myWork(tickets, projects, 'luke').map(({ project, rows }) => [
      project.name,
      rows.map(({ ticket, role }) => [ticket.id, role]),
    ]),
    [
      ['Alpha', [[1, 'Assigned']]],
      ['Beta', [[3, 'Review']]],
    ],
  );
  assert.deepEqual(myWork(tickets, projects, undefined), []);
});

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const pageSource = await readFile(
  new URL('../../apps/web/src/features/tickets/MyWork.tsx', import.meta.url),
  'utf8',
);
const pageJs = ts
  .transpileModule(pageSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  .outputText.replace(/import ['"]\.\/my-work\.css['"];\n/, '')
  .replace(
    /from ['"]\.\/ticket-status['"]/,
    `from 'data:text/javascript;base64,${Buffer.from(
      ts.transpileModule(
        await readFile(
          new URL('../../apps/web/src/features/tickets/ticket-status.ts', import.meta.url),
          'utf8',
        ),
        { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
      ).outputText,
    ).toString('base64')}'`,
  )
  .replace(
    /from ['"]\.\/my-work['"]/,
    `from 'data:text/javascript;base64,${Buffer.from(js).toString('base64')}'`,
  )
  .replace(
    /from ['"]\.\.\/board['"]/,
    `from 'data:text/javascript;base64,${Buffer.from(
      "export const columnColor = (c) => c ?? 'teal'; export const isDoneStatus = (s) => /^done$/i.test(s);",
    ).toString('base64')}'`,
  )
  .replace(
    /from ['"](react\/jsx-runtime|react|lucide-react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { MyWorkPage } = await import(
  'data:text/javascript;base64,' + Buffer.from(pageJs).toString('base64')
);
const page = (props) =>
  renderToStaticMarkup(createElement(MyWorkPage, { openTicket() {}, ...props }));

test('My work says Loading only while Convoy can still be reached', () => {
  assert.match(page({ state: null, unavailable: false }), /Loading…/);
  assert.doesNotMatch(page({ state: null, unavailable: true }), /Loading/);
});

test('My work shows the board column a ticket sits in as its status', () => {
  const html = page({
    unavailable: false,
    state: {
      currentUser: { id: 'luke' },
      projects: [{ id: 'a', name: 'Alpha' }],
      tickets: [ticket(7, 'a', { assignee: { kind: 'user', id: 'luke' }, status: 'Doing' })],
      boards: [
        {
          projectIds: ['a'],
          columns: [{ id: 'c1', name: 'Being built', value: 'Doing' }],
          tickets: [{ ticketId: 7, columnId: 'c1' }],
        },
      ],
    },
  });
  assert.match(html, /aria-label="Being built"/);
  assert.match(html, /Assigned <span>1<\/span>/);
});

test('My work keeps tickets to review on their own tab', () => {
  const html = page({
    unavailable: false,
    state: {
      currentUser: { id: 'luke' },
      projects: [{ id: 'a', name: 'Alpha' }],
      tickets: [ticket(8, 'a', { reviewerId: 'luke' })],
      boards: [],
    },
  });
  assert.match(html, /To review <span>1<\/span>/);
  assert.match(html, /Nothing is assigned to you\./);
});
