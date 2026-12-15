import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(
  new URL('../../apps/web/src/features/sessions/inbox.ts', import.meta.url),
  'utf8',
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { inboxCategory, inboxAction, inboxDetail } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('a row that needs you goes under Needs you; only what went wrong is Failed', () => {
  assert.equal(inboxCategory('Needs you'), 'review');
  assert.equal(inboxCategory('Failed'), 'failed');
  assert.equal(inboxCategory('Mentioned'), 'mention');
});

test('a row that can’t be answered in place offers one plain action', () => {
  assert.equal(inboxAction({ status: 'Needs you', action: 'Review changes' }), 'Review changes');
  assert.equal(inboxAction({ status: 'Needs you', action: 'Answer' }), 'Answer');
  assert.equal(inboxAction({ status: 'Needs you' }), 'Open');
  assert.equal(inboxAction({ status: 'Failed' }), 'Inspect');
});

test('a row that needs you shows only what it waits on; others lead with their word', () => {
  assert.equal(inboxDetail('Needs you'), 'Needs you');
  assert.equal(inboxDetail('Needs you', 'Approval needed: bash'), 'Approval needed: bash');
  assert.equal(inboxDetail('Failed', 'Implement ended without its result'), 'Failed · Implement ended without its result');
  assert.equal(inboxDetail('Failed', 'Failed. Check it.'), 'Failed. Check it.');
});

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const pageSource = await readFile(
  new URL('../../apps/web/src/features/sessions/Inbox.tsx', import.meta.url),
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
  .outputText.replace(/import ['"]\.\/inbox\.css['"];\n/, '')
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/api\/runtime['"]/,
    `from '${stub('export const useRuntime = () => ({}); export const command = async () => {};')}'`,
  )
  .replace(
    /from ['"]\.\/attention['"]/,
    `from '${stub('export const attentionItems = () => [];')}'`,
  )
  .replace(/from ['"]\.\/inbox['"]/, `from '${stub(js)}'`)
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/error['"]/,
    `from '${stub('export const errorMessage = (error) => String(error);')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/time['"]/,
    `from '${stub('export const formatDateTime = (value) => `on ${value}`; export const formatAgo = (value) => `${value} ago`;')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/initials['"]/,
    `from '${stub('export const nameInitials = (name) => name.slice(0, 2).toUpperCase();')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/proposed-change['"]/,
    `from '${stub('export const contentBefore = () => undefined;')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/lib\/tool-names['"]/,
    `from '${stub('export const toolName = (tool) => tool;')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/ui\/ProposedChange['"]/,
    `from '${stub('export const ProposedChange = () => null;')}'`,
  )
  .replace(
    /from ['"]\.\.\/\.\.\/shared\/ui\/InputRequestForm['"]/,
    `from '${stub('export const InputRequestForm = () => null;')}'`,
  )
  .replace(
    /from ['"]\.\/inbox-context['"]/,
    `from '${stub('export const lastMessage = () => undefined; export const recentSteps = () => [];')}'`,
  )
  .replace(
    /from ['"]lucide-react['"]/,
    `from '${stub('export const ArrowLeft = () => null; export const Sailboat = () => null; export const Terminal = () => null; export const Workflow = () => null;')}'`,
  )
  .replace(
    /from ['"](react\/jsx-runtime|react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  );
const { InboxPage } = await import(stub(pageJs));
const page = (inbox) =>
  renderToStaticMarkup(createElement(InboxPage, { inbox: { items: [], ...inbox }, open() {} }));

test('the Inbox says Loading only while loading, and nothing when Convoy is unreachable', () => {
  assert.match(page({ loading: true, disconnected: false }), /Loading…/);
  assert.match(page({ loading: false, disconnected: false }), /Nothing needs you right now/);
  // The page-wide connection notice explains an unreachable Convoy; the Inbox stays quiet.
  const offline = page({ loading: true, disconnected: true });
  assert.doesNotMatch(offline, /Loading|Nothing needs you|Couldn’t/);
});

const agent = { kind: 'agent', name: 'Pi' };
const flow = { kind: 'workflow', name: 'Release notes' };

test('rows say who is asking, how long ago, and what they wait on', () => {
  const html = page({
    loading: false,
    disconnected: false,
    items: [
      {
        id: 'run:a',
        title: 'Release notes',
        status: 'Needs you',
        reason: 'Approve release',
        at: '2026-12-09T09:00:00Z',
        from: flow,
        target: { kind: 'workflow', id: 'a' },
      },
      {
        id: 'mention:m',
        title: 'Fix the login redirect',
        status: 'Mentioned',
        reason: 'Can you check?',
        at: '2026-12-09T10:00:00Z',
        from: { kind: 'person', name: 'Kim Lee' },
        ticketId: 16,
        mentionId: 'm',
        target: { kind: 'ticket', id: 16 },
      },
    ],
  });
  // Newest first, each with its time and second line.
  assert.match(html, /Fix the login redirect.*Release notes/);
  assert.match(html, /<time dateTime="2026-12-09T10:00:00Z" title="on 2026-12-09T10:00:00Z">2026-12-09T10:00:00Z ago<\/time>/);
  assert.match(html, /inbox-from is-person[^>]*>KI<\/span>/);
  assert.match(html, /<span class="inbox-key">CVY-16<\/span>Kim Lee: “Can you check\?”/);
  assert.match(html, /inbox-from is-workflow/);
  assert.match(html, /<small>Approve release<\/small>/);
});

const answerable = (answer, extra = {}) =>
  page({
    loading: false,
    disconnected: false,
    items: [
      {
        id: 'session:a',
        title: 'Migrate billing',
        status: extra.status ?? 'Needs you',
        reason: 'Approval needed: Write file',
        from: agent,
        ticketId: 4,
        answer,
        target: { kind: 'conversation', id: 'a' },
      },
    ],
  });

test('the first row opens beside the list, answered there', () => {
  const html = answerable({ sessionId: 'a', approvalId: 'p1' });
  assert.match(html, /aria-current="true"/);
  assert.match(html, /<article class="inbox-preview" aria-label="Migrate billing">/);
  assert.match(html, />Allow<\/button>.*>Deny<\/button>/);
  assert.match(html, />Open chat<\/button>.*>Open ticket<\/button>/);
  assert.match(answerable({ sessionId: 'a', instance: 'one' }), />Approve<\/button>.*>Request changes<\/button>/);
  assert.match(answerable({ sessionId: 'a', instance: 'two', retry: true }, { status: 'Failed' }), />Retry<\/button>/);
});

test('a row that can’t be answered in place offers its page as the one action', () => {
  const html = answerable(undefined, { status: 'Failed' });
  assert.match(html, /class="primary"[^>]*>Inspect<\/button>/);
  assert.doesNotMatch(html, />Open chat<\/button>/);
  assert.match(answerable(undefined), /class="primary"[^>]*>Open chat<\/button>/);
});

test('the tabs count each kind of row', () => {
  const html = answerable(undefined, { status: 'Failed' });
  assert.match(html, /All <span>1<\/span>.*Needs you <span>0<\/span>.*Mentions <span>0<\/span>.*Failed <span>1<\/span>/);
});

test('a mention is its own Inbox category and quotes the comment', () => {
  assert.equal(inboxCategory('Mentioned'), 'mention');
  assert.equal(inboxDetail('Mentioned', 'Can you check?'), '“Can you check?”');
});
