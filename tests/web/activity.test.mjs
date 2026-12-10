import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
// Exercise the browser's pure module without requiring Node's experimental TS loader.
const source = await readFile(
  new URL('../../apps/web/src/features/chat/activity.ts', import.meta.url),
  'utf8',
);
const libJs = async (name) =>
  ts.transpileModule(
    await readFile(new URL(`../../apps/web/src/shared/lib/${name}.ts`, import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
const libUrl = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const toolNames = libUrl(
  (await libJs('tool-names')).replace("'./humanize'", `'${libUrl(await libJs('humanize'))}'`),
);
const compiled = ts
  .transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  .outputText.replace("'../../shared/lib/tool-names'", `'${toolNames}'`)
  .replace("'../../shared/lib/number'", `'${libUrl(await libJs('number'))}'`);
const { lineDiff, contentBefore } = await import(libUrl(await libJs('proposed-change')));
const { buildTimeline, toolGroupLabel, toolLabel } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);
const e = (seq, type, rest = {}) => ({ seq, type, at: 'now', agentSessionId: 'main', ...rest });
const session = { status: 'awaiting_review', pending: null, control: { busy: false } };
test('activity groups calls between messages, correlates denial and keeps identities separate', () => {
  const events = [
    e(1, 'user', { text: 'Go' }),
    e(2, 'tool_requested', { callId: 'a', tool: 'shell', args: { command: 'npm test' } }),
    e(3, 'approval_requested', {
      approval: { id: 'approve', callId: 'a', tool: 'shell', args: { command: 'npm test' } },
    }),
    e(4, 'approval_decision', { approvalId: 'approve', allow: false }),
    e(5, 'tool_result', { callId: 'a', tool: 'shell', isError: true, output: { error: 'Denied' } }),
    e(6, 'assistant', { text: 'Not run' }),
    e(7, 'tool_requested', {
      agentSessionId: 'other',
      callId: 'a',
      tool: 'read_file',
      args: { path: 'x' },
    }),
    e(8, 'tool_result', {
      agentSessionId: 'other',
      callId: 'a',
      tool: 'read_file',
      output: { text: 'OK' },
    }),
  ];
  const groups = buildTimeline(events, session).filter((i) => i.kind === 'tools');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].tools[0].status, 'denied');
  assert.equal(groups[1].tools[0].status, 'succeeded');
});
test('pending approval remains visible with truncated history and is bound to its exact ID', () => {
  const rows = buildTimeline([], {
    ...session,
    status: 'waiting_approval',
    pending: {
      id: 'live',
      callId: 'call',
      tool: 'write_file',
      args: { path: 'x', content: 'safe' },
    },
  });
  assert.equal(rows[0].tools[0].approvalId, 'live');
  assert.equal(rows[0].tools[0].status, 'approval');
});

test('legacy approvals without call IDs join their recorded result instead of appearing falsely stopped', () => {
  const rows = buildTimeline(
    [
      e(1, 'approval_requested', {
        approval: { id: 'old', tool: 'shell', args: { command: 'true' } },
      }),
      e(2, 'approval_decision', { approvalId: 'old', allow: true }),
      e(3, 'tool_started', { callId: 'call', tool: 'shell' }),
      e(4, 'tool_result', { callId: 'call', tool: 'shell', output: { code: 0 } }),
    ],
    session,
  );
  assert.equal(rows[0].tools.length, 1);
  assert.equal(rows[0].tools[0].status, 'succeeded');
});
test('write diff uses only a hash-matching read snapshot; unmatched writes have no fabricated old contents', () => {
  const events = [
    e(1, 'tool_requested', { callId: 'r', tool: 'read_file', args: { path: 'x' } }),
    e(2, 'tool_result', {
      callId: 'r',
      tool: 'read_file',
      output: { text: 'old', sha256: 'hash' },
    }),
    e(3, 'tool_requested', {
      callId: 'w',
      tool: 'write_file',
      args: { path: 'x', content: 'new', expectedHash: 'hash' },
    }),
    e(4, 'tool_requested', {
      callId: 'p',
      tool: 'apply_patch',
      args: { path: 'x', expectedHash: 'hash', edits: [{ oldText: 'old', newText: 'new' }] },
    }),
    e(5, 'tool_requested', {
      callId: 'w2',
      tool: 'write_file',
      args: { path: 'x', content: 'different', expectedHash: 'other' },
    }),
  ];
  const tools = buildTimeline(events, session)[0].tools;
  assert.equal(tools[1].before, 'old');
  assert.equal(tools[2].before, 'old');
  assert.equal(tools[3].before, undefined);
  assert.deepEqual(lineDiff('old', 'new'), [
    { kind: 'remove', text: 'old' },
    { kind: 'add', text: 'new' },
  ]);
});
test('step summaries say what the agent did in plain words, failures apart', () => {
  assert.deepEqual(
    toolGroupLabel([
      { tool: 'apply_patch', args: { path: 'src/a.ts', edits: [{}, {}] }, status: 'approval' },
    ]),
    { text: 'Needs you · Patch file', failed: '' },
  );
  assert.deepEqual(
    toolGroupLabel([
      { tool: 'search_files', args: { query: 'retry' }, status: 'succeeded' },
      { tool: 'read_file', args: { path: 'a' }, status: 'succeeded' },
      { tool: 'read_file', args: { path: 'b' }, status: 'succeeded' },
      { tool: 'shell', args: { command: 'npm test' }, status: 'failed' },
    ]),
    { text: 'Searched the code, read 2 files, ran npm test', failed: '1 failed' },
  );
  assert.deepEqual(
    toolGroupLabel([
      { tool: 'apply_patch', args: { path: 'a' }, status: 'succeeded' },
      { tool: 'write_file', args: { path: 'a' }, status: 'succeeded' },
      { tool: 'shell', args: { command: 'npm test' }, status: 'denied' },
      { tool: 'shell', args: { command: 'npm run lint' }, status: 'succeeded' },
    ]),
    { text: 'Edited a file, ran 2 commands', failed: '1 failed' },
  );
  assert.equal(
    toolGroupLabel([{ tool: 'web_search', args: {}, status: 'succeeded' }]).text,
    'Searched the web',
  );
});

test('tool names come from the shared list, with a readable fallback', () => {
  const name = (tool) => toolLabel({ tool, args: {} }).name;
  assert.equal(name('release_assignment'), 'Release ticket');
  assert.equal(name('stop_command'), 'Stop command');
  assert.equal(name('remember_context'), 'Remember context');
  assert.equal(name('github_create_issue'), 'Github create issue');
});

test('a pending write shows a diff against the read it is based on, in any view', () => {
  const events = [
    e(1, 'tool_requested', { callId: 'r', tool: 'read_file', args: { path: 'a.ts' } }),
    e(2, 'tool_result', { callId: 'r', tool: 'read_file', output: { text: 'old', sha256: 'h1' } }),
    e(3, 'approval_requested', {
      approval: {
        id: 'ap',
        tool: 'write_file',
        args: { path: 'a.ts', content: 'new', expectedHash: 'h1' },
      },
    }),
  ];
  assert.equal(contentBefore(events, 'ap'), 'old');
  events[2].approval.args.expectedHash = 'other';
  assert.equal(contentBefore(events, 'ap'), undefined);
});

test('a started helper is its own row, not a tool card, unless starting it failed', () => {
  const items = buildTimeline(
    [
      e(1, 'tool_requested', { tool: 'start_helper', callId: 'h1', args: { title: 'Auth' } }),
      e(2, 'tool_started', { tool: 'start_helper', callId: 'h1' }),
      e(3, 'helper_started', { helperSessionId: 'chat-1', title: 'Auth' }),
      e(4, 'tool_result', { tool: 'start_helper', callId: 'h1', output: { helperId: 'chat-1' } }),
      e(5, 'tool_requested', { tool: 'start_helper', callId: 'h2', args: { title: 'More' } }),
      e(6, 'tool_result', {
        tool: 'start_helper',
        callId: 'h2',
        isError: true,
        output: { error: 'Too many' },
      }),
    ],
    session,
  );
  assert.deepEqual(
    items.map((item) =>
      item.kind === 'event' ? item.event.type : item.tools.map((t) => t.status).join(),
    ),
    ['helper_started', 'failed'],
  );
});
