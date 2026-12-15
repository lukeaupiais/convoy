import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
async function compile(file) {
  return ts.transpileModule(
    await readFile(new URL(`../../apps/web/src/features/chat/${file}`, import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
}
const libJs = async (name) =>
  ts.transpileModule(
    await readFile(new URL(`../../apps/web/src/shared/lib/${name}.ts`, import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
const libUrl = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const toolNames = libUrl(
  (await libJs('tool-names')).replace("'./humanize'", `'${libUrl(await libJs('humanize'))}'`),
);
const activity = dataUrl(
  (await compile('activity.ts'))
    .replace("'../../shared/lib/tool-names'", `'${toolNames}'`)
    .replace("'../../shared/lib/number'", `'${libUrl(await libJs('number'))}'`),
);
const runtime = dataUrl(
  'export const owns = () => true; export const command = () => { throw new Error("Unexpected command"); };',
);
const proposedChangeLib = dataUrl(await compile('../../shared/lib/proposed-change.ts'));
const proposedChange = dataUrl(
  (await compile('../../shared/ui/ProposedChange.tsx'))
    .replace(/import '\.\/proposed-change\.css';/, '')
    .replace(/from "(react\/jsx-runtime)"/g, (_, name) => `from '${import.meta.resolve(name)}'`)
    .replace(/from '(react\/jsx-runtime)'/g, (_, name) => `from '${import.meta.resolve(name)}'`)
    .replace(
      "from '../lib/humanize'",
      `from '${dataUrl(await compile('../../shared/lib/humanize.ts'))}'`,
    )
    .replace("from '../lib/proposed-change'", `from '${proposedChangeLib}'`),
);
const accessRequest = dataUrl(
  (await compile('AccessRequest.tsx'))
    .replace(
      /from ['"](react(?:\/jsx-runtime)?|lucide-react)['"]/g,
      (_, name) => `from '${import.meta.resolve(name)}'`,
    )
    .replace(
      "from '../../shared/lib/agent-access'",
      `from '${dataUrl(await compile('../../shared/lib/agent-access.ts'))}'`,
    ),
);
const compiled = (await compile('ToolActivity.tsx'))
  .replace(/import '\.\/tool-activity\.css';/, '')
  .replace(
    /from '(react(?:\/jsx-runtime)?|lucide-react)'/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(
    /from "(react(?:\/jsx-runtime)?|lucide-react)"/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace("from './activity'", `from '${activity}'`)
  .replace("from './AccessRequest'", `from '${accessRequest}'`)
  .replace("from '../../shared/ui/ProposedChange'", `from '${proposedChange}'`)
  .replace(
    "from '../../shared/ui/InputRequestForm'",
    `from '${dataUrl('export const InputRequestForm = () => null;')}'`,
  )
  .replace("from '../../shared/lib/proposed-change'", `from '${proposedChangeLib}'`)
  .replace("from '../../shared/api/runtime'", `from '${runtime}'`)
  .replace(
    "from '../../shared/lib/error'",
    `from '${dataUrl(await compile('../../shared/lib/error.ts'))}'`,
  )
  .replace(
    "from '../../shared/lib/approval-scope'",
    `from '${dataUrl(await compile('../../shared/lib/approval-scope.ts'))}'`,
  )
  .replace(
    "from '../../shared/lib/number'",
    `from '${dataUrl(await compile('../../shared/lib/number.ts'))}'`,
  )
  .replace(
    "from '../../shared/lib/humanize'",
    `from '${dataUrl(await compile('../../shared/lib/humanize.ts'))}'`,
  );
const { ToolGroup } = await import(dataUrl(compiled));
const tool = (status, path) => ({ key: path, seq: 1, tool: 'read_file', args: { path }, status });
function render(tools, session = {}) {
  return renderToStaticMarkup(
    createElement(ToolGroup, { tools, session, working: false, act() {} }),
  );
}

test('finished steps fold into one plain summary that says what failed', () => {
  const html = render([tool('succeeded', 'successful.txt'), tool('failed', 'failed.txt')]);
  assert.doesNotMatch(html, /successful\.txt|failed\.txt/);
  assert.match(html, /Read 2 files/);
  assert.match(html, /class="tool-group-failed">· 1 failed/);
  assert.match(html, /aria-expanded="false"/);
});

test('approval and running operations remain visible alongside collapsed successes', () => {
  const html = render([
    tool('succeeded', 'successful.txt'),
    tool('approval', 'approval.txt'),
    tool('running', 'running.txt'),
  ]);
  assert.doesNotMatch(html, /successful\.txt/);
  assert.match(html, /approval\.txt/);
  assert.match(html, /running\.txt/);
});

test('lost commands count as failed even if the tool has already returned successfully', () => {
  const html = render(
    [{ ...tool('succeeded', 'lost.txt'), callId: 'command', agentSessionId: 'agent' }],
    {
      commands: [{ callId: 'command', agentSessionId: 'agent', state: 'lost' }],
    },
  );
  assert.match(html, /· 1 failed/);
});

const dock = (await compile('ApprovalDock.tsx'))
  .replace(/import '\.\/approval-dock\.css';/, '')
  .replace(
    /from ['"](react(?:\/jsx-runtime)?|lucide-react)['"]/g,
    (_, name) => `from '${import.meta.resolve(name)}'`,
  )
  .replace(/from ['"]\.\.\/\.\.\/shared\/ui\/ProposedChange['"]/, `from '${proposedChange}'`)
  .replace(/from ['"]\.\.\/\.\.\/shared\/lib\/tool-names['"]/, `from '${toolNames}'`);
const { ApprovalDock } = await import(dataUrl(dock));
const pendingSession = (rule) => ({
  control: {},
  pending: {
    id: 'p',
    tool: 'shell',
    args: { command: 'npm test -- --repeat 20' },
    ...(rule ? { rule: { label: 'npm test', scope: 'project' } } : {}),
  },
});
const renderDock = (session) =>
  renderToStaticMarkup(
    createElement(ApprovalDock, {
      session,
      agent: 'Convoy',
      working: false,
      act() {},
      onTellInstead() {},
    }),
  );

test('a waiting command shows once in the dock with numbered answers', () => {
  const html = renderDock(pendingSession(true));
  assert.match(html, /Allow Convoy to run this command\?/);
  assert.match(html, /<pre>npm test -- --repeat 20<\/pre>/);
  assert.match(html, /<kbd>1<\/kbd>Yes</);
  assert.match(html, /<kbd>2<\/kbd>Yes, and don’t ask again for npm test/);
  assert.match(html, /<kbd>3<\/kbd>No, and tell Convoy what to do instead/);
});

test('without a saved rule the dock offers Yes and No only', () => {
  const html = renderDock(pendingSession(false));
  assert.doesNotMatch(html, /don’t ask again/);
  assert.match(html, /<kbd>2<\/kbd>No/);
});

test('the transcript keeps a quiet waiting line instead of a second approval card', () => {
  const html = render(
    [{ ...tool('approval', 'x'), tool: 'shell', args: { command: 'npm test' }, approvalId: 'p' }],
    {
      pending: { id: 'p', tool: 'shell', args: { command: 'npm test' } },
    },
  );
  assert.match(html, /Needs you/);
  assert.doesNotMatch(html, /Allow once|<button[^>]*>Deny/);
});

test('an edited file shows as a chip with lines added and removed', () => {
  const html = render([
    {
      ...tool('succeeded', 'tests/retry.test.ts'),
      tool: 'apply_patch',
      args: {
        path: 'tests/retry.test.ts',
        edits: [{ oldText: 'await wait(200);', newText: 'vi.useFakeTimers();\nawait vi.advanceTimersByTimeAsync(300);' }],
      },
    },
  ]);
  assert.match(html, /Edited a file/);
  assert.match(html, /class="tool-change"/);
  assert.match(html, /retry\.test\.ts<\/span><span class="tool-change-add">\+2<\/span><span class="tool-change-remove">−1</);
  assert.match(html, /View changes/);
});
