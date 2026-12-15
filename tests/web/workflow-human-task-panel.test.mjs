import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const sharedLib = async (name) =>
  ts.transpileModule(
    await readFile(new URL(`../../apps/web/src/shared/lib/${name}.ts`, import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
const stubs = {
  '../../shared/lib/humanize': await sharedLib('humanize'),
  '../../shared/lib/display-value': await sharedLib('display-value'),
  '../../shared/ui/Select':
    "import { createElement } from '" +
    import.meta.resolve('react') +
    "'; export const Select = (props) => createElement('select', props);",
};
const formFields = ts
  .transpileModule(
    await readFile(new URL('../../apps/web/src/shared/ui/FormFields.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  )
  .outputText.replace(/import ['"][^'"]+\.css['"];/g, '')
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(/from ['"]\.\/Select['"]/, `from '${url(stubs['../../shared/ui/Select'])}'`);
stubs['../../shared/ui/FormFields'] = formFields;
const js = ts
  .transpileModule(
    await readFile(
      new URL('../../apps/web/src/features/workflows/WorkflowHumanTaskPanel.tsx', import.meta.url),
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
  .outputText.replace(/import ['"][^'"]+\.css['"];/g, '')
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(/from ['"](\.\.?\/[^'"]+)['"]/g, (match, path) =>
    path in stubs ? `from '${url(stubs[path])}'` : match,
  );
const { WorkflowHumanTaskPanel } = await import(url(js));

const node = {
  id: 'review',
  kind: 'human',
  humanTask: {
    form: {
      fields: [
        { id: 'reason', label: 'Reason', type: 'text', required: true },
        { id: 'urgent', label: 'Urgent', type: 'boolean' },
        {
          id: 'team',
          label: 'Team',
          type: 'choice',
          options: [
            { value: 'web', label: 'Web' },
            { value: 'api', label: 'API' },
          ],
        },
      ],
    },
    outcomes: [
      { id: 'approve', label: 'Approve' },
      { id: 'reject', label: 'Send back' },
    ],
  },
};
const noop = () => {};
const render = (props = {}) =>
  renderToStaticMarkup(
    createElement(WorkflowHumanTaskPanel, {
      node,
      values: {},
      evidence: [],
      onValuesChange: noop,
      onMaterialChange: noop,
      onOutcomeChange: noop,
      onSubmit: noop,
      onCaptureDocument: noop,
      onReadEvidence: noop,
      onPrepareOutcome: noop,
      onDecide: noop,
      ...props,
    }),
  );

test('a step without a human task renders nothing', () => {
  assert.equal(render({ node: { id: 'agent', kind: 'agent' } }), '');
});

test('the form shows each field with its own control', () => {
  const html = render({ values: { reason: 'Looks right', urgent: true, team: 'api' } });
  assert.match(html, /aria-label="Human task"/);
  assert.match(html, /<span>Reason<\/span><textarea rows="2" required="">Looks right<\/textarea>/);
  assert.match(html, /<legend>Urgent<\/legend>.*aria-pressed="true">Yes<\/button>/);
  assert.match(html, /<legend>Team<\/legend>.*aria-pressed="true">API<\/button>/);
  assert.match(html, /<button type="submit" class="primary">Save response<\/button>/);
  assert.doesNotMatch(html, /Outcome/);
});

test('outcomes appear once a response is saved, and Review waits for a choice', () => {
  const html = render({ response: { values: {} } });
  assert.match(html, /<option value="reject">Send back<\/option>/);
  assert.match(html, /<button type="button" class="secondary" disabled="">Review<\/button>/);
  assert.match(
    render({ response: { values: {} }, selectedOutcomeId: 'approve' }),
    /<button type="button" class="secondary">Review<\/button>/,
  );
});

test('the review lists answers in plain words and names the decision button after the outcome', () => {
  const html = render({
    response: { values: {} },
    selectedOutcomeId: 'reject',
    review: {
      response: { values: { reason: 'Missing tests', urgent: false } },
      evidence: [{ id: 'ev1', name: 'notes.md' }],
      materialDigest: 'f'.repeat(64),
      reservation: {
        preview: {
          activity: 'Create ticket',
          input: { ticketTitle: 'Add tests', due_date: 'Friday' },
        },
      },
    },
  });
  assert.match(html, /<dt>Reason<\/dt><dd>Missing tests<\/dd>/);
  assert.match(html, /<dt>Urgent<\/dt><dd>No<\/dd>/);
  assert.match(html, /<li>notes\.md<\/li>/);
  assert.match(html, /Prepared action · Create ticket/);
  assert.match(html, /<dt>Ticket title<\/dt><dd>Add tests<\/dd>/);
  assert.match(html, /<dt>Due date<\/dt><dd>Friday<\/dd>/);
  assert.match(html, /<button type="button" class="primary">Send back<\/button>/);
});

test('every control is disabled while busy', () => {
  const html = render({ disabled: true, response: { values: {} }, selectedOutcomeId: 'approve' });
  assert.doesNotMatch(html, /<(input|select|button)(?![^>]*disabled="")[^>]*>/);
});
