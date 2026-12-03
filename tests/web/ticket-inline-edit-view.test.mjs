import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const react = import.meta.resolve('react');
const imports = {
  'lucide-react': stub(`export const Pencil = () => null;`),
  '../workflows': stub(
    `import { createElement } from '${react}'; export const WorkflowArtifactContent = ({ text }) => createElement('div', null, text);`,
  ),
  './ticket-inline-edit': stub('export const inlineTextPatch = () => null;'),
  '../../shared/api/presence': stub('export const useEditingPresence = () => {};'),
};
const source = await readFile(
  new URL('../../apps/web/src/features/tickets/TicketInlineEdit.tsx', import.meta.url),
  'utf8',
);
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
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { InlineTicketTitle, InlineTicketDescription } = await import(stub(js));

const ticket = { id: 1, title: 'Fix login', description: '' };
const save = async () => true;
const title = (props) =>
  renderToStaticMarkup(createElement(InlineTicketTitle, { ticket, save, ...props }));
const description = (props, children = createElement('p', null, 'Body')) =>
  renderToStaticMarkup(
    createElement(InlineTicketDescription, { ticket, save, ...props }, children),
  );

test('an editable title is a button that says it edits', () => {
  assert.equal(
    title({ editable: true }),
    '<h1 id="ticket-title-1"><button type="button" class="ticket-inline-title" title="Edit title">Fix login</button></h1>',
  );
});

test('a read-only title is plain text', () => {
  assert.equal(title({ editable: false }), '<h1 id="ticket-title-1">Fix login</h1>');
});

test('an empty description offers to add one, or says there is none', () => {
  assert.match(description({ editable: true }), />Add description<\/button>/);
  assert.equal(description({ editable: false }), '<p class="ticket-empty">No description.</p>');
});

test('a description can be edited from a labelled button', () => {
  const html = description({ editable: true, ticket: { ...ticket, description: 'Body' } });
  assert.match(html, /<p>Body<\/p>/);
  assert.match(html, /aria-label="Edit description"/);
  assert.equal(
    description({ editable: false, ticket: { ...ticket, description: 'Body' } }),
    '<p>Body</p>',
  );
});
