import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import { createSecretSealer } from '../../apps/daemon/src/adapters/auth/secret-sealer.mjs';

const credential = { token: async () => 'test-token', status: async () => ({ connected: true }) };

async function fixture({ placed = true, previews, commitGate } = {}) {
  const files = new Map([['src/a.ts', 'one\ntwo\n']]);
  const requests = [];
  const runners = {
    execute: async (_runner, request) => {
      requests.push(request);
      if (request.action === 'probe')
        return {
          repository: '/fixture',
          tools: ['read_file', 'list_files', 'write_file'],
          shell: true,
        };
      if (request.action === 'provision' && request.direct) return { path: '/fixture', branch: 'main', direct: true };
      if (request.action === 'provision')
        return {
          path: `/fixture/.convoy-worktrees/${request.workspaceId}`,
          branch: `convoy/${request.workspaceId}`,
        };
      if (request.action === 'diff')
        return { status: '', diff: '', digest: 'none', truncated: false };
      if (request.action === 'commit') {
        await commitGate?.promise;
        return { commit: 'abc1234', sync: { upstream: null, ahead: 1, behind: 0 } };
      }
      if (request.action === 'preview_fetch' || request.action === 'service_fetch')
        return { status: 200, headers: [], body: '' };
      if (request.action === 'plugin_view')
        return request.operation === 'start'
          ? { port: 41234, path: '/embedded/index.html', title: 'System' }
          : { status: 200, headers: [], body: '' };
      if (request.action === 'push')
        return { sync: { upstream: 'origin/convoy/code-x', ahead: 0, behind: 0 } };
      if (request.action === 'data') return { asked: request.request };
      if (request.action === 'explorer') return { path: request.to ?? request.path };
      if (request.action === 'worktree') {
        if (request.operation === 'list')
          return { worktrees: [{ path: '/fixture', branch: 'main' }, { path: '/codex/feature', branch: 'codex/feature' }] };
        if (request.operation === 'files') return { paths: ['codex.ts'], truncated: false };
        return { text: 'codex\n', sha256: 'hash:codex', truncated: false, nextOffset: null, nextColumn: null };
      }
      if (request.action === 'language_start')
        return { serverId: '11111111-2222-3333-4444-555555555555', rootUri: 'file:///workspace', state: 'running' };
      if (request.action === 'language_send') return { accepted: request.messages.length };
      if (request.action === 'language_read')
        return { serverId: request.serverId, messages: ['{"id":1}'], cursor: request.cursor + 1, state: 'running' };
      if (request.action !== 'tool') throw new Error(`Unexpected ${request.action}`);
      const { name, args } = request;
      if (name === 'search_files')
        return {
          hits: [{ path: 'src/a.ts', line: 2, text: 'two', before: [], after: [] }],
          truncated: false,
          engine: 'ripgrep',
        };
      if (name === 'list_files')
        return {
          paths: [...files.keys()]
            .filter((path) => args.path === '.' || path.startsWith(`${args.path}/`))
            .sort(),
          truncated: false,
        };
      if (name === 'read_file') {
        // Serve one line per page so the daemon has to page through the file.
        const lines = files.get(args.path).split('\n').slice(0, -1);
        const line = args.offset;
        const last = line >= lines.length;
        return {
          text: lines[line - 1] + (last ? '\n' : ''),
          sha256: `hash:${files.get(args.path)}`,
          startLine: line,
          endLine: line,
          truncated: !last,
          nextOffset: last ? null : line + 1,
          nextColumn: null,
        };
      }
      if (name === 'write_file') {
        const old = files.has(args.path) ? `hash:${files.get(args.path)}` : '';
        if (old !== args.expectedHash) throw new Error('File changed since it was read.');
        files.set(args.path, args.content);
        return { path: args.path, sha256: `hash:${args.content}` };
      }
      throw new Error(`Unexpected tool ${name}`);
    },
    // One plugin that adds a language server to Code.
    pluginStore: async (_runner, request) => {
      requests.push({ action: `plugin_${request.operation}`, ...request });
      if (request.operation === 'call') return { content: [{ type: 'text', text: `callers of ${request.args.symbol}` }] };
      if (request.operation !== 'install') return { servers: {} };
      const digest = 'a'.repeat(64);
      const record = {
        name: 'graph', format: 'claude', skills: [], commands: [], agents: [], hooks: [], skipped: [],
        hasExecutables: false, diagnostics: [], convoy: {}, digest,
        mcpServers: { graph: { command: 'graph-mcp' } },
        lspServers: { graph: { command: 'graph-lsp', args: [], extensionToLanguage: { '.py': 'python' } } },
        code: { views: [{ id: 'system', title: 'System', command: ['graph', 'view', '--port', '${port}'], path: '/embedded/index.html' }],
          commands: [{ id: 'callers', title: 'Show callers', server: 'graph', tool: 'callers', arguments: { symbol: '${symbol}', at: '${file}:${line}', folder: '${workspaceFolder}' } }],
        },
      };
      return { status: 'installed', path: `/plugins/graph/${digest}`, record };
    },
    close: async () => {},
  };
  const directory = await mkdtemp(join(tmpdir(), 'convoy-code-test-'));
  const runtime = await createRuntime({
    directory,
    secretSealer: await createSecretSealer(directory),
    generate: async function* () {
      yield {
        type: 'result',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'done' }],
          timestamp: Date.now(),
          stopReason: 'stop',
        },
      };
    },
    runners,
    previews,
    models: [{ id: 'test-model' }],
    auth: credential,
  });
  const act = (action, input = {}) =>
    runtime.command({ action, client: 'test-web-client', ...input });
  const projectId = (await runtime.snapshot()).projects[0].id;
  const runner = await act('registerRunner', {
    name: 'Local',
    kind: 'local',
    repository: '/fixture',
  });
  const project = (await runtime.snapshot()).projects[0];
  if (placed)
    await act('setPlacement', {
      projectId,
      revision: project.revision,
      placement: { mode: 'pinned', runnerId: runner.id },
    });
  return { runtime, act, projectId, files, requests, runner };
}

test('a person opens their own code workspace and reads and saves its files', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const opened = await f.act('openCode', { projectId: f.projectId });
  assert.match(opened.sessionId, /^code-/);
  // Code opens the checkout itself, on its own branch; only agents get worktrees.
  assert.equal(opened.branch, 'main');
  assert.equal(opened.workspace, '/fixture');
  assert.deepEqual(await f.act('openCode', { projectId: f.projectId }), opened);
  assert.deepEqual(opened.agentBranches, []);
  // Each open asks the runner again, since the branch can change in the terminal.
  assert.deepEqual(
    f.requests.filter((r) => r.action === 'provision').map((r) => r.direct),
    [true, true],
  );

  const session = { sessionId: opened.sessionId };
  await assert.rejects(
    f.runtime.command({ action: 'listFiles', client: 'other-tab-client', ...session }),
    /Claim session control/,
  );
  // A runner that can't list one folder answers with its file paths, which become entries.
  assert.deepEqual(await f.act('listFiles', session), {
    entries: [{ name: 'src', folder: true, ignored: false }],
    truncated: false,
  });
  assert.deepEqual(await f.act('listFiles', { ...session, path: 'src' }), {
    entries: [{ name: 'a.ts', folder: false, ignored: false }],
    truncated: false,
  });
  assert.deepEqual(
    f.requests.filter((r) => r.name === 'list_files').map((r) => r.args),
    [
      { path: '.', entries: true },
      { path: 'src', entries: true },
    ],
  );
  const file = await f.act('readFile', { ...session, path: 'src/a.ts' });
  assert.deepEqual(file, { text: 'one\ntwo\n', hash: 'hash:one\ntwo\n' });
  const saved = await f.act('writeFile', {
    ...session,
    path: 'src/a.ts',
    content: 'three\n',
    baseHash: file.hash,
  });
  assert.equal(saved.hash, 'hash:three\n');
  assert.equal(f.files.get('src/a.ts'), 'three\n');
  await assert.rejects(
    f.act('writeFile', { ...session, path: 'src/a.ts', content: 'stale\n', baseHash: file.hash }),
    /changed since it was read/,
  );

  // The explorer's folder, move and delete go to the runner as the person.
  assert.deepEqual(
    await f.act('changeFiles', { ...session, operation: 'move', path: 'src/a.ts', to: 'src/b.ts' }),
    { path: 'src/b.ts' },
  );
  await assert.rejects(f.act('changeFiles', { ...session, operation: 'chmod', path: 'src' }), /Choose a new folder/);
  await assert.rejects(f.act('changeFiles', { ...session, operation: 'move', path: 'src' }), /File path/);
  assert.deepEqual(
    f.requests
      .filter((r) => r.action === 'explorer')
      .map(({ operation, path, to }) => ({ operation, path, to })),
    [{ operation: 'move', path: 'src/a.ts', to: 'src/b.ts' }],
  );

  // Commit and push go to the runner for this workspace's worktree.
  assert.deepEqual(await f.act('commitCode', { ...session, message: 'Change a' }), {
    commit: 'abc1234',
    sync: { upstream: null, ahead: 1, behind: 0 },
  });
  assert.equal((await f.act('pushCode', session)).sync.upstream, 'origin/convoy/code-x');
  const sent = f.requests.filter((r) => ['commit', 'push'].includes(r.action));
  assert.deepEqual(
    sent.map(({ action, workspace, message }) => ({ action, workspace, message })),
    [
      {
        action: 'commit',
        workspace: '/fixture',
        message: 'Change a',
      },
      {
        action: 'push',
        workspace: '/fixture',
        message: undefined,
      },
    ],
  );

  // A code workspace isn't a chat or a run.
  const snapshot = await f.runtime.snapshot();
  assert.ok(!snapshot.sessions.some((s) => s.id === opened.sessionId));
  assert.ok(!snapshot.conversations?.some((c) => c.sessionId === opened.sessionId));
});

test('a project that verifies in throwaway copies still opens code', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const project = (await f.runtime.snapshot()).projects[0];
  await f.act('setExecutionProfile', {
    projectId: f.projectId,
    revision: project.revision,
    profile: 'verify',
  });
  const opened = await f.act('openCode', { projectId: f.projectId });
  assert.deepEqual(await f.act('listFiles', { sessionId: opened.sessionId }), {
    entries: [{ name: 'src', folder: true, ignored: false }],
    truncated: false,
  });
});

test('a project without a runner has no code workspace', async (t) => {
  const f = await fixture({ placed: false });
  t.after(() => f.runtime.close());
  await assert.rejects(
    f.act('openCode', { projectId: f.projectId }),
    /no runner with its repository/,
  );
});

test('only your own code workspace can be changed', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const chat = await f.act('createConversation', { requestId: 'chat-one', projectId: f.projectId });
  await f.act('claim', { sessionId: chat.sessionId, label: 'Web' });
  await assert.rejects(
    f.act('writeFile', { sessionId: chat.sessionId, path: 'a', content: '', baseHash: '' }),
    /Only your own code workspace/,
  );
  await assert.rejects(
    f.act('pushCode', { sessionId: chat.sessionId }),
    /Only your own code workspace/,
  );
  // Reading another session's worktree needs no control of it, only a worktree.
  await assert.rejects(
    f.runtime.command({
      action: 'listFiles',
      client: 'other-tab-client',
      sessionId: chat.sessionId,
    }),
    /isn’t ready yet/,
  );
});

test('Code relays language server messages for the person’s own workspace', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const { sessionId } = await f.act('openCode', { projectId: f.projectId });
  const opened = await f.act('openLanguageServer', { sessionId, language: 'typescript' });
  assert.equal(opened.rootUri, 'file:///workspace');
  const serverId = opened.serverId;
  await f.act('sendLanguageServer', { sessionId, serverId, messages: ['{"id":1,"method":"initialize"}'] });
  const read = await f.act('readLanguageServer', { sessionId, serverId, cursor: 0, waitMs: 20000 });
  assert.deepEqual(read.messages, ['{"id":1}']);
  const start = f.requests.find((r) => r.action === 'language_start');
  assert.equal(start.workspace, '/fixture');
  assert.ok(['contained', 'trusted'].includes(start.accessMode));
  assert.deepEqual(
    f.requests.filter((r) => r.action === 'language_read').map(({ cursor, waitMs }) => ({ cursor, waitMs })),
    [{ cursor: 0, waitMs: 20000 }],
  );
  await assert.rejects(
    f.act('openLanguageServer', { sessionId, language: 'cobol' }),
    /no language server for cobol/,
  );
  await assert.rejects(
    f.act('readLanguageServer', { sessionId, serverId: '../x' }),
    /Invalid language server ID/,
  );
  // Another tab can't talk to this workspace's servers without taking control.
  await assert.rejects(
    f.runtime.command({ action: 'readLanguageServer', client: 'other-tab-client', sessionId, serverId }),
    /Claim session control/,
  );
  const chat = await f.act('createConversation', { requestId: 'chat-lsp', projectId: f.projectId });
  await f.act('claim', { sessionId: chat.sessionId, label: 'Web' });
  await assert.rejects(
    f.act('openLanguageServer', { sessionId: chat.sessionId, language: 'typescript' }),
    /your own code workspace/,
  );
});

test('a plugin on the folder’s runner adds its language server to Code until its Code place is turned off', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const plugin = await f.act('installPlugin', { runnerId: f.runner.id, source: { kind: 'path', path: '/src/graph' }, trusted: true });
  const opened = await f.act('openCode', { projectId: f.projectId });
  assert.deepEqual(opened.plugins, [
    {
      pluginId: plugin.id,
      name: 'graph',
      views: [{ id: 'system', title: 'System' }],
      commands: [{ id: 'callers', title: 'Show callers' }],
      languageServers: [{ name: 'graph', extensionToLanguage: { '.py': 'python' } }],
    },
  ]);
  const { sessionId } = opened;
  await f.act('openLanguageServer', { sessionId, language: 'python', plugin: { pluginId: plugin.id, server: 'graph' } });
  const start = f.requests.findLast((r) => r.action === 'language_start');
  assert.deepEqual(start.plugin, { name: 'graph', digest: 'a'.repeat(64), server: 'graph' });
  await assert.rejects(
    f.act('openLanguageServer', { sessionId, language: 'python', plugin: { pluginId: plugin.id, server: 'other' } }),
    /no such language server/,
  );
  await f.act('setPluginSandbox', { pluginId: plugin.id, sandbox: 'contained' });
  await assert.rejects(
    f.act('openLanguageServer', { sessionId, language: 'python', plugin: { pluginId: plugin.id, server: 'graph' } }),
    /Sandboxed plugins add nothing to Code/,
  );
  await f.act('setPluginSandbox', { pluginId: plugin.id, sandbox: 'host' });
  await f.act('setPluginPlace', { pluginId: plugin.id, place: 'code', enabled: false });
  assert.deepEqual((await f.act('openCode', { projectId: f.projectId })).plugins, []);
  await assert.rejects(
    f.act('openLanguageServer', { sessionId, language: 'python', plugin: { pluginId: plugin.id, server: 'graph' } }),
    /off in Code/,
  );
});

test('Code lists the branches agents work on and opens them read-only', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  await f.act('ensure', { taskId: '1', title: 'Show a run row' });
  await f.act('claim', { taskId: '1', label: 'Web' });
  await f.act('start', { taskId: '1', text: 'Go', model: 'test-model', requestId: 'agent-run' });
  for (let i = 0; i < 150 && !(await f.runtime.snapshot('1')).sessions[0]?.workspace; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  const agent = (await f.runtime.snapshot('1')).sessions[0];
  const opened = await f.act('openCode', { projectId: f.projectId });
  assert.deepEqual(opened.agentBranches, [
    { sessionId: agent.id, branch: agent.workspace.branch, title: 'CVY-1 Show a run row' },
  ]);
  // Reading the agent's branch doesn't take its session from whoever controls it.
  const reader = { client: 'code-reader-client', sessionId: agent.id };
  assert.deepEqual(await f.runtime.command({ action: 'listFiles', ...reader }), {
    entries: [{ name: 'src', folder: true, ignored: false }],
    truncated: false,
  });
  assert.equal(
    (await f.runtime.command({ action: 'readFile', ...reader, path: 'src/a.ts' })).text,
    'one\ntwo\n',
  );
  await assert.rejects(
    f.runtime.command({
      action: 'writeFile',
      ...reader,
      path: 'src/a.ts',
      content: 'x',
      baseHash: '',
    }),
    /Claim session control|Only your own code workspace/,
  );
  await assert.rejects(
    f.runtime.command({ action: 'changeFiles', ...reader, operation: 'delete', path: 'src' }),
    /Claim session control|Only your own code workspace/,
  );
  await assert.rejects(
    f.runtime.command({ action: 'commitCode', ...reader, message: 'x' }),
    /Claim session control|Only your own code workspace/,
  );
  assert.equal((await f.runtime.snapshot('1')).sessions[0].lease.client, 'test-web-client');
});

test('Data queries the project database through your own workspace, never with a password', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const { sessionId } = await f.act('openCode', { projectId: f.projectId });
  assert.deepEqual(await f.act('findDatabases', { sessionId }), { asked: { op: 'find' } });
  await assert.rejects(f.act('dataTables', { sessionId }), /Connect a database first/);
  const project = (await f.runtime.snapshot()).projects[0];
  const env = { source: 'env', file: '.env', key: 'DATABASE_URL', label: 'app_dev' };
  await assert.rejects(
    f.act('setProjectDatabase', {
      projectId: f.projectId,
      revision: project.revision,
      database: { ...env, file: '../secrets' },
    }),
    /env file/,
  );
  await assert.rejects(
    f.act('setProjectDatabase', {
      projectId: f.projectId,
      revision: project.revision,
      database: { source: 'sqlite', path: '../x.db', label: 'x' },
    }),
    /in the repository/,
  );
  const saved = await f.act('setProjectDatabase', {
    projectId: f.projectId,
    revision: project.revision,
    database: env,
  });
  assert.deepEqual(saved.database, { ...env, readOnly: true });
  const table = { schema: 'public', name: 'users' };
  const asked = await f.act('dataTable', {
    sessionId,
    table,
    filter: { column: 'email', op: 'contains', value: 'ada' },
    offset: 50,
  });
  assert.deepEqual(asked, {
    asked: {
      op: 'table',
      database: saved.database,
      table,
      filter: { column: 'email', op: 'contains', value: 'ada' },
      sort: undefined,
      offset: 50,
    },
  });
  assert.equal((await f.act('runQuery', { sessionId, sql: 'select 1' })).asked.sql, 'select 1');
  await assert.rejects(f.act('runQuery', { sessionId, sql: ' ' }), /Write a query/);
  // Someone else's tab can't run queries in your workspace.
  await assert.rejects(
    f.runtime.command({ action: 'runQuery', client: 'other-client', sessionId, sql: 'select 1' }),
    /Claim session control/,
  );
  const saved1 = await f.act('saveDataQuery', {
    projectId: f.projectId,
    name: 'overdue.sql',
    sql: 'select 1',
  });
  assert.deepEqual(
    saved1.queries.map((q) => [q.name, q.sql]),
    [['overdue', 'select 1']],
  );
  const id = saved1.queries[0].id;
  await f.act('saveDataQuery', { projectId: f.projectId, id, name: 'late', sql: 'select 2' });
  assert.deepEqual((await f.runtime.snapshot()).projects[0].queries, [
    { id, name: 'late', sql: 'select 2' },
  ]);
  assert.deepEqual((await f.act('deleteDataQuery', { projectId: f.projectId, id })).queries, []);
  // A pasted URL is a project secret; the runner gets it only with the request.
  await f.act('saveProjectSecret', {
    projectId: f.projectId,
    name: 'DATABASE_URL',
    value: 'postgres://app:pw@db/app',
  });
  const fromSecret = await f.act('setProjectDatabase', {
    projectId: f.projectId,
    revision: saved.revision,
    database: { source: 'secret', name: 'DATABASE_URL', label: 'app' },
  });
  assert.deepEqual(fromSecret.database, {
    source: 'secret',
    name: 'DATABASE_URL',
    label: 'app',
    readOnly: true,
  });
  assert.equal(
    (await f.act('dataTables', { sessionId })).asked.database.url,
    'postgres://app:pw@db/app',
  );
  assert.doesNotMatch(JSON.stringify(await f.runtime.snapshot()), /app:pw@db/);
  const cleared = await f.act('setProjectDatabase', {
    projectId: f.projectId,
    revision: fromSecret.revision,
    database: null,
  });
  assert.equal(cleared.database, undefined);
});

test('a preview opens only on a runner with full access, for the person controlling Code', async (t) => {
  const opened = [];
  const previews = {
    open: async (input) => (
      opened.push(input),
      { origin: 'http://127.0.0.1:1', url: 'http://127.0.0.1:1/x' }
    ),
  };
  const f = await fixture({ previews });
  t.after(() => f.runtime.close());
  await f.act('updateRunner', { ...f.runner, runnerId: f.runner.id, accessMode: 'trusted' });
  const session = { sessionId: (await f.act('openCode', { projectId: f.projectId })).sessionId };
  await assert.rejects(f.act('openPreview', { ...session, port: 5173 }), /full access/);
  await f.act('trustCode', { projectId: f.projectId, trusted: true });
  await assert.rejects(f.act('openPreview', { ...session, port: 70000 }), /port from 1 to 65535/);
  assert.deepEqual(await f.act('openPreview', { ...session, port: 5173, path: '/login' }), {
    origin: 'http://127.0.0.1:1',
    url: 'http://127.0.0.1:1/x',
  });
  assert.equal(opened[0].key, `${session.sessionId}:5173`);
  assert.equal(opened[0].path, '/login');
  await opened[0].forward({ method: 'GET', path: '/', headers: {} });
  const fetched = f.requests.find((r) => r.action === 'preview_fetch');
  assert.equal(fetched.port, 5173);
  assert.equal(fetched.accessMode, 'trusted');
  assert.equal(fetched.workspace, '/fixture');
});

test('a contained runner has no previews', async (t) => {
  const f = await fixture({ previews: { open: async () => assert.fail('should not open') } });
  t.after(() => f.runtime.close());
  const session = { sessionId: (await f.act('openCode', { projectId: f.projectId })).sessionId };
  await assert.rejects(f.act('openPreview', { ...session, port: 5173 }), /full access/);
});

test('a contained workspace opens a service the runner declares, for the person controlling Code', async (t) => {
  const opened = [];
  const previews = {
    open: async (input) => (opened.push(input), { origin: 'http://127.0.0.1:2', url: 'http://127.0.0.1:2/x' }),
  };
  const f = await fixture({ previews });
  t.after(() => f.runtime.close());
  const session = { sessionId: (await f.act('openCode', { projectId: f.projectId })).sessionId };
  await assert.rejects(f.act('openService', { ...session, service: 'Bad Name' }), /Invalid service name/);
  assert.deepEqual(await f.act('openService', { ...session, service: 'system-view', path: '/embedded/index.html' }), {
    origin: 'http://127.0.0.1:2',
    url: 'http://127.0.0.1:2/x',
  });
  assert.equal(opened[0].key, `${session.sessionId}:service:system-view`);
  assert.equal(opened[0].path, '/embedded/index.html');
  await opened[0].forward({ method: 'GET', path: '/', headers: {} });
  const fetched = f.requests.find((r) => r.action === 'service_fetch');
  assert.equal(fetched.service, 'system-view');
  assert.equal(fetched.accessMode, undefined);
  assert.equal(fetched.workspace, '/fixture');
});

test('a plugin’s view starts on the folder’s runner and is served to the person controlling Code', async (t) => {
  const opened = [];
  const previews = {
    open: async (input) => (opened.push(input), { origin: 'http://127.0.0.1:3', url: 'http://127.0.0.1:3/x' }),
  };
  const f = await fixture({ previews });
  t.after(() => f.runtime.close());
  const plugin = await f.act('installPlugin', { runnerId: f.runner.id, source: { kind: 'path', path: '/src/graph' }, trusted: true });
  await f.act('updateRunner', { ...f.runner, runnerId: f.runner.id, accessMode: 'trusted' });
  const session = { sessionId: (await f.act('openCode', { projectId: f.projectId })).sessionId };
  // A view runs as you, so only once you trust the folder.
  await assert.rejects(f.act('openPluginView', { ...session, pluginId: plugin.id, view: 'system' }), /Trust this folder/);
  await f.act('trustCode', { projectId: f.projectId, trusted: true });
  await assert.rejects(f.act('openPluginView', { ...session, pluginId: plugin.id, view: 'other' }), /no such view/);
  await assert.rejects(f.act('openPluginView', { ...session, pluginId: plugin.id, view: 'system', host: 'javascript:alert(1)' }), /web address/);
  const view = await f.act('openPluginView', { ...session, pluginId: plugin.id, view: 'system', host: 'http://127.0.0.1:5173' });
  assert.deepEqual(view, { origin: 'http://127.0.0.1:3', url: 'http://127.0.0.1:3/x', title: 'System' });
  const start = f.requests.find((r) => r.action === 'plugin_view');
  assert.deepEqual({ operation: start.operation, plugin: start.plugin, accessMode: start.accessMode }, {
    operation: 'start',
    plugin: { name: 'graph', digest: 'a'.repeat(64), view: 'system' },
    accessMode: 'trusted',
  });
  assert.equal(opened[0].key, `${session.sessionId}:plugin:${plugin.id}:system`);
  // The view is told which page frames it and which folder is open.
  assert.equal(opened[0].path, '/embedded/index.html?host=http%3A%2F%2F127.0.0.1%3A5173&workspace=%2Ffixture');
  await opened[0].forward({ method: 'GET', path: '/', headers: {} });
  assert.equal(f.requests.findLast((r) => r.action === 'plugin_view').operation, 'fetch');
  await f.act('setPluginPlace', { pluginId: plugin.id, place: 'code', enabled: false });
  await assert.rejects(f.act('openPluginView', { ...session, pluginId: plugin.id, view: 'system' }), /off in Code/);
});

test('a plugin’s palette command calls its tool in the folder with the file, line and word filled in', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const plugin = await f.act('installPlugin', { runnerId: f.runner.id, source: { kind: 'path', path: '/src/graph' }, trusted: true });
  const { sessionId } = await f.act('openCode', { projectId: f.projectId });
  await assert.rejects(f.act('runPluginCommand', { sessionId, pluginId: plugin.id, command: 'other' }), /no such command/);
  const result = await f.act('runPluginCommand', {
    sessionId,
    pluginId: plugin.id,
    command: 'callers',
    context: { file: 'src/a.ts', line: 2, symbol: 'CodePage' },
  });
  assert.deepEqual(result, { content: [{ type: 'text', text: 'callers of CodePage' }] });
  const call = f.requests.findLast((r) => r.action === 'plugin_call');
  assert.equal(call.tool, 'callers');
  assert.equal(call.server, 'graph');
  assert.ok(call.workingDirectory);
  assert.deepEqual(call.args, { symbol: 'CodePage', at: 'src/a.ts:2', folder: call.workingDirectory });
});

test('Code lists the repository’s other worktrees and reads them through the person’s own workspace', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const opened = await f.act('openCode', { projectId: f.projectId });
  const session = { sessionId: opened.sessionId };
  assert.deepEqual((await f.act('listWorktrees', session)).worktrees, [
    { path: '/fixture', branch: 'main' },
    { path: '/codex/feature', branch: 'codex/feature' },
  ]);
  const worktree = '/codex/feature';
  assert.deepEqual(await f.act('listFiles', { ...session, worktree }), {
    entries: [{ name: 'codex.ts', folder: false, ignored: false }],
    truncated: false,
  });
  assert.deepEqual(await f.act('readFile', { ...session, worktree, path: 'codex.ts' }), {
    text: 'codex\n',
    hash: 'hash:codex',
  });
  const workspace = '/fixture';
  assert.deepEqual(
    f.requests.filter((r) => r.action === 'worktree').map(({ operation, workspace: at, worktree: from, path }) => ({ operation, at, from, path })),
    [
      { operation: 'list', at: workspace, from: undefined, path: undefined },
      { operation: 'files', at: workspace, from: worktree, path: '.' },
      { operation: 'read', at: workspace, from: worktree, path: 'codex.ts' },
    ],
  );
  // Only the workspace's own client reads through it, and only reads: nothing is written to another worktree.
  await assert.rejects(
    f.runtime.command({ action: 'listFiles', client: 'other-tab-client', ...session, worktree }),
    /Claim session control/,
  );
  await assert.rejects(
    async () => f.act('writeFile', { ...session, worktree, path: 'codex.ts', content: '', baseHash: '' }),
    /Unsupported field for writeFile: worktree/,
  );
  // An agent's session can't be used to reach other worktrees.
  const chat = await f.act('createConversation', { requestId: 'chat-wt', projectId: f.projectId });
  await assert.rejects(
    f.act('listFiles', { sessionId: chat.sessionId, worktree }),
    /from your own code workspace/,
  );
});

test('Find in Files searches your workspace through the runner', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const { sessionId } = await f.act('openCode', { projectId: f.projectId });
  assert.deepEqual(await f.act('searchFiles', { sessionId, query: 'tw', glob: '*.ts' }), {
    hits: [{ path: 'src/a.ts', line: 2, text: 'two' }],
    truncated: false,
  });
  const sent = f.requests.find((r) => r.name === 'search_files');
  assert.deepEqual(sent.args, {
    query: 'tw',
    regex: false,
    caseSensitive: false,
    glob: '*.ts',
    limit: 500,
  });
  await assert.rejects(f.act('searchFiles', { sessionId, query: '' }), /Search/);
});

test('Quick Open finds files by the letters of their names', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const { sessionId } = await f.act('openCode', { projectId: f.projectId });
  const found = await f.act('findFiles', { sessionId, query: 'src/A.t' });
  assert.ok(found.paths.includes('src/a.ts'));
  const sent = f.requests.filter((r) => r.name === 'list_files').at(-1);
  assert.deepEqual(sent.args, { path: '.', glob: '*[aA]*[.]*[tT]*', limit: 1000 });
  await assert.rejects(f.act('findFiles', { sessionId, query: '[]' }), /part of a file name/);
});

test('opening files and folders doesn’t wait behind a slow command', async (t) => {
  let release;
  const commitGate = { promise: new Promise((resolve) => (release = resolve)) };
  const f = await fixture({ commitGate });
  t.after(() => f.runtime.close());
  const session = { sessionId: (await f.act('openCode', { projectId: f.projectId })).sessionId };
  let committed = false;
  const commit = f.act('commitCode', { ...session, message: 'Slow' }).then(() => (committed = true));
  await new Promise((resolve) => setImmediate(resolve));
  // Reads answer while the commit still holds the command queue.
  assert.equal((await f.act('listFiles', { ...session, path: 'src' })).entries[0].name, 'a.ts');
  assert.equal((await f.act('readFile', { ...session, path: 'src/a.ts' })).text, 'one\ntwo\n');
  assert.equal((await f.act('diff', session)).status, '');
  assert.equal(committed, false);
  release();
  await commit;
});

test('reading files doesn’t make open tabs rebuild their snapshots', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const session = { sessionId: (await f.act('openCode', { projectId: f.projectId })).sessionId };
  await f.act('claim', session);
  let changes = 0;
  const unsubscribe = f.runtime.subscribe((change) => change.type === 'change' && changes++);
  t.after(unsubscribe);
  await f.act('listFiles', { ...session, path: 'src' });
  await f.act('readFile', { ...session, path: 'src/a.ts' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(changes, 0);
  // A save that changes the read model still tells them.
  await f.act('heartbeat', session);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(changes > 0);
});

test('Code runs as you in a folder you trust, and only browses it until then', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  // A contained runner keeps the project's sandbox, and its folders can't be trusted.
  const contained = await f.act('openCode', { projectId: f.projectId });
  assert.equal(contained.trust, 'contained');
  await assert.rejects(f.act('trustCode', { projectId: f.projectId, trusted: true }), /only runs code in a sandbox/);

  await f.act('updateRunner', { ...f.runner, runnerId: f.runner.id, accessMode: 'trusted' });
  const opened = await f.act('openCode', { projectId: f.projectId });
  assert.equal(opened.trust, 'ask');
  const session = { sessionId: opened.sessionId };
  const file = await f.act('readFile', { ...session, path: 'src/a.ts' });
  await assert.rejects(
    f.act('writeFile', { ...session, path: 'src/a.ts', content: 'x\n', baseHash: file.hash }),
    /denies workspace writes/,
  );

  assert.equal((await f.act('trustCode', { projectId: f.projectId, trusted: true })).trust, 'trusted');
  assert.equal(
    (await f.act('writeFile', { ...session, path: 'src/a.ts', content: 'x\n', baseHash: file.hash })).hash,
    'hash:x\n',
  );
  // The answer is kept: opening Code again stays trusted, and it can be taken back.
  assert.equal((await f.act('openCode', { projectId: f.projectId })).trust, 'trusted');
  assert.equal((await f.act('trustCode', { projectId: f.projectId, trusted: false })).trust, 'ask');
});

test('a person opens any of the project’s folders, and Code remembers the ones they opened', async (t) => {
  const f = await fixture();
  t.after(() => f.runtime.close());
  const first = await f.act('openCode', { projectId: f.projectId });
  assert.equal(first.runnerId, f.runner.id);
  const other = await f.act('registerRunner', { name: 'Other', kind: 'local', repository: '/other' });
  await assert.rejects(f.act('openCode', { projectId: f.projectId, runnerId: 'missing' }), /isn’t part of this project/);
  const second = await f.act('openCode', { projectId: f.projectId, runnerId: other.id });
  assert.notEqual(second.sessionId, first.sessionId);
  assert.equal(second.runnerId, other.id);
  assert.deepEqual(second.folders.map((folder) => folder.runnerId), [other.id, f.runner.id]);
  // Without a folder, Code opens the one you had open last; picking the first again reuses its session.
  assert.equal((await f.act('openCode', { projectId: f.projectId })).sessionId, second.sessionId);
  assert.equal((await f.act('openCode', { projectId: f.projectId, runnerId: f.runner.id })).sessionId, first.sessionId);
});
