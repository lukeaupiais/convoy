import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionExecution } from '../../apps/daemon/src/modules/execution/session-execution.mjs';

function fixture(execute) {
  const logged = [];
  const execution = createSessionExecution({
    commandLogs: { append: async (_id, chunks) => logged.push(...chunks), remove: async () => {} },
    runners: { execute },
    runnerFor: () => ({ id: 'runner', kind: 'local', environmentId: 'build' }),
    placement: {},
    event: () => {},
    save: async () => {},
    isClosing: () => false,
    executionPolicy: {
      resolve: () => ({ envelope: { isolation: 'contained', process: {} }, profileId: 'build', digest: 'd' }),
      toolRestriction: () => undefined,
    },
    secretsFor: (_session, runner) => (runner.environmentId === 'build' ? { API_KEY: 'sk-live-999' } : {}),
  });
  const session = { id: 's', projectId: 'alpha', runnerId: 'runner', workspace: { path: '/w' }, commands: [] };
  return { execution, session, logged };
}

test('shell commands get secrets and their output comes back masked', async () => {
  let sent;
  const { execution, session, logged } = fixture(async (_runner, request, _signal, progress) => {
    sent = request;
    await progress({ commandId: 'c', cursor: 1, state: 'running', chunks: [{ stream: 'stdout', text: 'token sk-live-999' }], output: 'token sk-live-999' }, async () => {});
    return { output: 'done sk-live-999', code: 0 };
  });
  const result = await execution.tool(session, 'shell', { command: 'echo $API_KEY' });
  assert.deepEqual(sent.secretEnv, { API_KEY: 'sk-live-999' });
  assert.equal(result.output, 'done ***');
  assert.deepEqual(logged, [{ stream: 'stdout', text: 'token ***' }]);
  assert.equal(session.commands[0].output, 'token ***');
  assert.deepEqual(execution.secretNames(session), ['API_KEY']);
});

test('other tools never carry secrets, but their results are masked too', async () => {
  let sent;
  const { execution, session } = fixture(async (_runner, request) => {
    sent = request;
    return { content: 'API_KEY=sk-live-999' };
  });
  const result = await execution.tool(session, 'read_file', { path: '.env.local' });
  assert.equal('secretEnv' in sent, false);
  assert.equal(result.content, 'API_KEY=***');
});

test('errors are masked', async () => {
  const { execution, session } = fixture(async () => {
    throw new Error('failed with sk-live-999');
  });
  await assert.rejects(execution.tool(session, 'shell', { command: 'x' }), { message: 'failed with ***' });
});

test('a remote sign-in server is called through the plugin’s runner, with no runner or folder of the session’s own', async () => {
  let called;
  const execution = createSessionExecution({
    commandLogs: {},
    runners: { execute: async () => assert.fail('no runner command'), pluginStore: async (runner, request) => { called = { runner: runner.id, request }; return { content: [] }; } },
    runnerFor: () => { throw new Error('Select a registered runner.'); },
    pluginRunner: () => ({ id: 'host' }),
    extensionTool: () => ({ extension: { adapter: 'plugin-mcp', id: 'gmail', revision: 'r', server: 'gmail', tool: 'search_threads', pluginId: 'pg', remote: true } }),
    placement: {}, event: () => {}, save: async () => {}, isClosing: () => false, executionPolicy: {},
  });
  const principal = { kind: 'user', userId: 'local' };
  await execution.tool({ id: 's', executionPrincipal: principal, commands: [] }, 'gmail__search_threads', { query: 'code' });
  assert.equal(called.runner, 'host');
  assert.equal('workingDirectory' in called.request, false);
  assert.deepEqual(called.request.as, { pluginId: 'pg', principal });
});
