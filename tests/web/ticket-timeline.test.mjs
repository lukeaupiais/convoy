import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const jsx = import.meta.resolve('react/jsx-runtime');
const transpile = async (path) =>
  ts
    .transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    })
    .outputText.replace(
      /from ['"](react\/jsx-runtime|react)['"]/g,
      (_, name) => `from '${import.meta.resolve(name)}'`,
    );
const stubs = {
  '../../shared/api/runtime': 'export const command = async () => ({ result: {} });',
  '../../shared/lib/browser': "export const newId = () => 'id';",
  '../workflows': `import { jsx } from '${jsx}';
    export const WorkflowArtifactContent = ({ text }) => jsx('p', { children: text });`,
  './ticket-activity': url(
    await transpile('../../apps/web/src/features/tickets/ticket-activity.ts'),
  ),
  '../../shared/lib/error': 'export const errorMessage = (e) => String(e);',
  '../../shared/ui/ConfirmDialog': 'export const confirmAction = async () => true;',
  '../../shared/lib/time': 'export const formatDateTime = (value) => value;',
};
stubs['./mentions'] = url(await transpile('../../apps/web/src/features/tickets/mentions.ts'));
stubs['./MentionTextarea'] = url(
  (await transpile('../../apps/web/src/features/tickets/MentionTextarea.tsx')).replace(
    /from ['"]\.\/mentions['"]/,
    `from '${stubs['./mentions']}'`,
  ),
);
const js = (await transpile('../../apps/web/src/features/tickets/TicketTimeline.tsx')).replace(
  /from ['"](\.\.?\/[^'"]+)['"]/g,
  (match, path) =>
    path in stubs
      ? `from '${stubs[path].startsWith('data:') ? stubs[path] : url(stubs[path])}'`
      : match,
);
const { TicketTimeline } = await import(url(js));
const at = new Date().toISOString();
const entry = (sequence, actor, kind, data) => ({
  id: `e${sequence}`,
  ticketId: 7,
  sequence,
  at,
  actor,
  kind,
  data,
});
const me = { kind: 'user', id: 'u1' };
const render = (ticketActivity, runtimeAvailable = true) =>
  renderToStaticMarkup(
    createElement(TicketTimeline, {
      state: {
        ticketActivity,
        currentUser: { id: 'u1', displayName: 'Luke' },
        projectMembers: [{ userId: 'u2', displayName: 'Sam' }],
      },
      ticket: { id: 7 },
      runtimeAvailable,
      onError: () => {},
    }),
  );

test('your own comments can be edited or deleted, other people’s cannot', () => {
  const html = render([
    entry(1, me, 'comment', { body: 'Mine' }),
    entry(2, { kind: 'user', id: 'u2' }, 'comment', { body: 'Theirs', editedAt: at }),
  ]);
  assert.match(html, /<strong>You<\/strong>/);
  assert.match(html, /<strong>Sam<\/strong>/);
  assert.equal(html.match(/data-edit-comment=/g).length, 1);
  assert.equal(html.match(/>Delete</g).length, 1);
  assert.match(html, /<span>edited<\/span>/);
  assert.match(html, /<p>Mine<\/p>/);
});

test('a deleted comment says so and has no actions', () => {
  const html = render([entry(1, me, 'comment', { deleted: true, deletedAt: at })]);
  assert.match(html, /Comment deleted\./);
  assert.doesNotMatch(html, />Edit<|>Delete</);
});

test('older activity can be loaded when the first entry is not the start', () => {
  assert.match(render([entry(5, me, 'comment', { body: 'Hi' })]), /Show older activity/);
  assert.doesNotMatch(render([entry(1, me, 'comment', { body: 'Hi' })]), /Show older activity/);
});

test('the comment box is disabled while offline and Comment shows only with a draft', () => {
  const html = render([], false);
  assert.match(html, /<textarea aria-label="Leave a comment"[^>]*disabled=""/);
  assert.doesNotMatch(html, />Comment</);
});
