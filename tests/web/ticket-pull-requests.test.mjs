import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const stub = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const react = import.meta.resolve('react');
const imports = {
  'lucide-react': stub(
    `import { createElement } from '${react}'; const icon = () => createElement('svg'); export const ArrowUpRight = icon, Check = icon, GitPullRequest = icon, Plus = icon, X = icon;`,
  ),
  '../../shared/api/runtime': stub('export const command = async () => ({});'),
  '../../shared/lib/error': stub('export const errorMessage = (error) => error.message;'),
  '../../shared/lib/number': stub(
    'export const countLabel = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;',
  ),
  '../../shared/lib/shipped': stub(
    ts.transpileModule(
      await readFile(new URL('../../apps/web/src/shared/lib/shipped.ts', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
    ).outputText,
  ),
  '../../shared/lib/time': stub('export const formatDateTime = () => "Dec 2, 10:00";'),
  '../../shared/ui/NumberInput': stub(
    `import { createElement } from '${react}'; export const NumberInput = ({ onChange, ...props }) => createElement('input', { ...props, readOnly: true });`,
  ),
  '../review': stub(
    "export const fixCiStatus = (pull) => pull.autoMerge ? { tone: 'working', title: 'Fixing CI' } : undefined;",
  ),
  '../../shared/ui/Select': stub(
    `import { createElement } from '${react}'; export const Select = (props) => createElement('select', props);`,
  ),
};
const source = await readFile(
  new URL('../../apps/web/src/features/tickets/TicketPullRequests.tsx', import.meta.url),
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
  .outputText.replace(/import '\.\/ticket-pull-requests\.css';/, '')
  .replace(/from ['"]([^'"]+)['"]/g, (match, name) =>
    imports[name]
      ? `from '${imports[name]}'`
      : name === 'react' || name === 'react/jsx-runtime'
        ? `from '${import.meta.resolve(name)}'`
        : match,
  );
const { TicketPullRequests } = await import(stub(js));

const pull = (fields) => ({
  id: 'l1',
  connectionId: 'gh',
  ticketId: 16,
  linkedBy: 'id',
  repository: 'acme/app',
  number: 42,
  url: 'https://github.com/acme/app/pull/42',
  title: 'Keep the query string',
  description: '',
  author: { login: 'sam' },
  branch: 'sam/cvy-16-login',
  base: 'main',
  state: 'open',
  draft: false,
  headSha: 'abc',
  requestedReviewers: [],
  checks: [],
  reviews: [],
  updatedAt: '2026-12-02T10:00:00Z',
  syncedAt: '2026-12-02T10:00:00Z',
  ...fields,
});
const connection = {
  id: 'gh',
  organizationId: 'org',
  name: 'Acme',
  repositories: ['acme/app'],
  enabled: true,
};
const render = (state, openReview = () => {}) =>
  renderToStaticMarkup(
    createElement(TicketPullRequests, {
      state: {
        projects: [{ id: 'p1', organizationId: 'org' }],
        githubConnections: [],
        pullRequests: [],
        ...state,
      },
      ticket: { id: 16, projectId: 'p1' },
      runtimeAvailable: true,
      openReview,
    }),
  );

test('without a GitHub connection or linked pull requests, nothing shows', () => {
  assert.equal(render({}), '');
  assert.equal(render({ githubConnections: [{ ...connection, organizationId: 'other' }] }), '');
});

test('with a connection but no pull requests, it says how to link one', () => {
  const html = render({ githubConnections: [connection] });
  assert.match(html, /Link a pull request/);
  assert.match(html, /Put CVY-16 in a branch name or title/);
});

test('open pull requests come first with checks, approvals and a review button', () => {
  const html = render({
    githubConnections: [connection],
    pullRequests: [
      pull({
        id: 'old',
        number: 38,
        title: 'Add tests',
        state: 'merged',
        updatedAt: '2026-12-03T00:00:00Z',
        reviews: [{ login: 'luke', state: 'approved', sha: 'x' }],
      }),
      pull({
        requestedReviewers: ['luke'],
        checks: [
          { name: 'test', state: 'passed' },
          { name: 'lint', state: 'pending' },
        ],
      }),
      pull({ id: 'other', ticketId: 17, number: 9, title: 'Elsewhere' }),
    ],
  });
  assert.ok(html.indexOf('Keep the query string') < html.indexOf('Add tests'));
  assert.doesNotMatch(html, /Elsewhere/);
  assert.match(html, /1 check running/);
  assert.match(html, /Review requested/);
  assert.match(html, /class="primary"[^>]*>Review changes/);
  assert.match(html, /Merged/);
  assert.match(html, /approved by luke/);
  assert.match(html, /merged Dec 2, 10:00/);
});

test('only pull requests linked by hand can be unlinked', () => {
  const byId = render({ pullRequests: [pull({})] });
  assert.doesNotMatch(byId, /Unlink pull request/);
  const byHand = render({ pullRequests: [pull({ linkedBy: 'hand' })] });
  assert.match(byHand, /aria-label="Unlink pull request #42"/);
});

test('an open pull request says when Fix CI and merge is on', () => {
  const watch = { status: 'fixing', since: '', model: 'm', attempts: [] };
  const html = render({
    githubConnections: [connection],
    pullRequests: [pull({ autoMerge: watch })],
  });
  assert.match(html, /class="ticket-pull-fix is-working">Fixing CI</);
  assert.doesNotMatch(
    render({
      githubConnections: [connection],
      pullRequests: [pull({ state: 'merged', autoMerge: watch })],
    }),
    /ticket-pull-fix/,
  );
});

test('a ticket whose pull request merged, with none still open, shows as shipped', () => {
  const html = render({ pullRequests: [pull({ state: 'merged' })] });
  assert.match(html, /Shipped/);
  assert.match(html, /#42 merged into main/);
  assert.doesNotMatch(
    render({ pullRequests: [pull({ state: 'merged' }), pull({ id: 'l2', number: 43 })] }),
    /Shipped/,
  );
});
