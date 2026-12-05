import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';

const message = (content, stopReason) => ({
  role: 'assistant',
  content,
  stopReason,
  timestamp: Date.now(),
});
const call = (id, name, args) =>
  message([{ type: 'toolCall', id, name, arguments: args }], 'toolUse');
const until = async (read) => {
  for (let attempt = 0; attempt < 300; attempt++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out');
};

test('an agent asks for one site, you allow it for the chat, and its next command can reach it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-chat-access-'));
  const shells = [];
  let turn = 0;
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: {
      execute: async (_runner, request) => {
        if (request.action === 'probe')
          return {
            repository: '/fixture',
            tools: ['read_file', 'shell'],
            shell: true,
            sandboxNetwork: ['host', 'allowlist'],
          };
        if (request.action === 'provision')
          return { path: `/fixture/${request.workspaceId}`, branch: request.workspaceId };
        if (request.action === 'diff') return { digest: 'same' };
        if (request.name === 'shell') shells.push(request);
        return { code: 0, output: 'installed', stopped: false };
      },
    },
    generate: async function* () {
      turn++;
      yield {
        type: 'result',
        message:
          turn === 1
            ? call('access-1', 'request_access', {
                reason: 'Install packages',
                internet: 'sites',
                site: 'registry.npmjs.org',
              })
            : turn === 2
              ? call('shell-1', 'shell', { command: 'npm ci' })
              : message([{ type: 'text', text: 'done' }], 'stop'),
      };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) =>
    runtime.command({ action, client: 'chat-access-test', ...input });
  const runner = await command('registerRunner', {
    name: 'Fixture',
    kind: 'local',
    repository: '/fixture',
    projectIds: ['agent-platform'],
  });
  const { sessionId } = await command('createConversation', {
    requestId: 'access-chat',
    projectId: 'agent-platform',
    placement: { mode: 'pinned', runnerId: runner.id },
  });
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  await command('claim', { sessionId });
  await command('start', { sessionId, requestId: 'one', text: 'install and test', model: 'test' });

  const request = await until(
    async () => (await session()).pending?.access && (await session()).pending,
  );
  assert.equal(request.access.site, 'registry.npmjs.org');
  assert.deepEqual(request.access.current, { files: 'edit', internet: 'off', approvals: 'ask' });
  await command('decide', {
    sessionId,
    approvalId: request.id,
    decision: 'allow_chat',
    breadth: 'site',
  });

  const shell = await until(async () => {
    const pending = (await session()).pending;
    return pending?.tool === 'shell' && pending;
  });
  await command('decide', { sessionId, approvalId: shell.id, decision: 'allow_once' });
  await until(async () => !(await session()).control.busy);

  assert.deepEqual(shells[0].execution.grant.envelope.network, {
    mode: 'allowlist',
    allowedDomains: ['registry.npmjs.org'],
  });
  const done = await session();
  assert.ok(
    done.events.some(
      (event) => event.type === 'access_changed' && event.site === 'registry.npmjs.org',
    ),
  );
  const project = (await runtime.snapshot()).projects.find((item) => item.id === 'agent-platform');
  assert.equal(project.executionProfile, 'ask', 'allowing for the chat leaves the project alone');

  await command('setChatAccess', {
    sessionId,
    access: { files: 'edit', internet: 'off', approvals: 'auto' },
  });
  assert.equal((await session()).executionGrant.profileId, 'auto');
});

test('reading a page on a site the chat can’t reach asks first, then reads it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-web-read-'));
  const reads = [];
  let turn = 0;
  let result;
  const web = {
    async read(url, { allow }) {
      const host = new URL(url).hostname;
      if (!allow(host))
        throw Object.assign(new Error(`${host} is not an approved site`), { site: host });
      reads.push(url);
      return { url, title: 'Install', text: 'Run npm i' };
    },
    async search() {
      throw new Error('unused');
    },
  };
  const runtime = await createRuntime({
    directory,
    web,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* (input) {
      turn++;
      if (turn === 2) result = input.prompt.messages.findLast((m) => m.role === 'toolResult');
      yield {
        type: 'result',
        message:
          turn === 1
            ? call('read-1', 'read_page', { url: 'https://docs.example.com/install' })
            : message([{ type: 'text', text: 'done' }], 'stop'),
      };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) =>
    runtime.command({ action, client: 'web-read-test', ...input });
  const { sessionId } = await command('createConversation', {
    requestId: 'web-chat',
    projectId: 'agent-platform',
  });
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  await command('claim', { sessionId });
  await command('start', {
    sessionId,
    requestId: 'one',
    text: 'how do I install it?',
    model: 'test',
  });

  const request = await until(
    async () => (await session()).pending?.access && (await session()).pending,
  );
  assert.equal(request.access.site, 'docs.example.com');
  await command('decide', {
    sessionId,
    approvalId: request.id,
    decision: 'allow_once',
    breadth: 'site',
  });
  await until(async () => !(await session()).control.busy);

  assert.deepEqual(reads, ['https://docs.example.com/install']);
  assert.match(JSON.stringify(result), /Run npm i/);
  assert.match(JSON.stringify(result), /untrusted/);
  assert.equal(
    (await session()).approvedSites?.length ?? 0,
    0,
    'allowing once leaves the chat as it was',
  );
});

test('the browser asks for a site like page reading, and needs Whole computer access for localhost', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-browser-'));
  const opened = [];
  const results = [];
  let turn = 0;
  const browser = {
    async open(key, url, { allow, local }) {
      const host = new URL(url).hostname;
      if (host === 'localhost' ? !local : !allow(host))
        throw Object.assign(new Error(`${host} is not an approved site`), { site: host });
      opened.push([key, url]);
      return { url, title: 'Example', text: 'Hello', elements: ['[1] link "More"'] };
    },
    frame: () => ({ bytes: Buffer.from('jpeg'), count: opened.length }),
    close: async () => {},
  };
  const runtime = await createRuntime({
    directory,
    browser,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* (input) {
      turn++;
      if (turn > 1) results.push(input.prompt.messages.findLast((m) => m.role === 'toolResult'));
      yield {
        type: 'result',
        message:
          turn === 1
            ? call('open-1', 'browser_open', { url: 'https://example.org/' })
            : turn === 2
              ? call('open-2', 'browser_open', { url: 'http://localhost:3000/' })
              : message([{ type: 'text', text: 'done' }], 'stop'),
      };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) =>
    runtime.command({ action, client: 'browser-test', ...input });
  const { sessionId } = await command('createConversation', {
    requestId: 'browser-chat',
    projectId: 'agent-platform',
  });
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  await command('claim', { sessionId });
  await command('start', { sessionId, requestId: 'one', text: 'look at it', model: 'test' });

  const request = await until(
    async () => (await session()).pending?.access && (await session()).pending,
  );
  assert.equal(request.access.site, 'example.org');
  await command('decide', {
    sessionId,
    approvalId: request.id,
    decision: 'allow_chat',
    breadth: 'site',
  });
  await until(async () => !(await session()).control.busy);

  assert.deepEqual(
    opened.map(([, url]) => url),
    ['https://example.org/'],
  );
  assert.match(JSON.stringify(results[0]), /Hello/);
  assert.match(JSON.stringify(results[1]), /Whole computer access/);
  assert.deepEqual((await session()).browser, {
    url: 'https://example.org/',
    title: 'Example',
    frame: 1,
  });
  await command('closeBrowser', { sessionId });
  assert.equal((await session()).browser, undefined);
});

test('the agent makes an artifact and saves a second version of it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-artifact-'));
  let turn = 0;
  let id;
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* (input) {
      turn++;
      if (turn === 2)
        id = JSON.parse(
          input.prompt.messages.findLast((m) => m.role === 'toolResult').content[0].text,
        ).id;
      yield {
        type: 'result',
        message:
          turn === 1
            ? call('a-1', 'create_artifact', {
                title: 'Plan',
                kind: 'markdown',
                content: '# Plan\n\nOne',
              })
            : turn === 2
              ? call('a-2', 'update_artifact', { id, content: '# Plan\n\nTwo' })
              : message([{ type: 'text', text: 'done' }], 'stop'),
      };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) =>
    runtime.command({ action, client: 'artifact-test', ...input });
  const { sessionId } = await command('createConversation', {
    requestId: 'artifact-chat',
    projectId: 'agent-platform',
  });
  const session = async () => (await runtime.snapshot(sessionId)).sessions[0];
  await command('claim', { sessionId });
  await command('start', { sessionId, requestId: 'one', text: 'write a plan', model: 'test' });
  await until(async () => turn >= 3 && !(await session()).control.busy);

  const [artifact] = (await session()).artifacts;
  assert.equal(artifact.title, 'Plan');
  assert.deepEqual(
    artifact.versions.map((v) => v.version),
    [1, 2],
  );
  const latest = await runtime.readContext(sessionId, artifact.versions[1].fileId);
  assert.equal(latest.bytes.toString(), '# Plan\n\nTwo');
  assert.deepEqual(
    (await session()).events.filter((e) => e.type === 'artifact_saved').map((e) => e.version),
    [1, 2],
  );
});

test('the agent remembers a project fact, later chats see it, and a person can forget it', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-memory-'));
  let turn = 0;
  const prompts = [];
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* (input) {
      turn++;
      prompts.push(JSON.stringify(input.prompt));
      yield {
        type: 'result',
        message:
          turn === 1
            ? call('m-1', 'remember', { text: 'Deploys go through the release branch' })
            : message([{ type: 'text', text: 'ok' }], 'stop'),
      };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) =>
    runtime.command({ action, client: 'memory-test', ...input });
  const project = async () =>
    (await runtime.snapshot()).projects.find((p) => p.id === 'agent-platform');
  const chat = async (requestId) => {
    const { sessionId } = await command('createConversation', {
      requestId,
      projectId: 'agent-platform',
    });
    await command('claim', { sessionId });
    const before = turn;
    await command('start', { sessionId, requestId: `${requestId}-1`, text: 'hi', model: 'test' });
    await until(
      async () => turn > before && !(await runtime.snapshot(sessionId)).sessions[0].control.busy,
    );
    return sessionId;
  };

  const first = await chat('memory-one');
  const [item] = (await project()).memory;
  assert.equal(item.text, 'Deploys go through the release branch');
  const saved = (await runtime.snapshot(first)).sessions[0].events.find((e) => e.type === 'memory_saved');
  assert.equal(saved.memoryId, item.id);
  assert.equal(saved.projectId, 'agent-platform');

  await chat('memory-two');
  assert.match(prompts.at(-1), /Deploys go through the release branch/);

  await command('removeProjectMemory', { projectId: 'agent-platform', id: item.id });
  assert.deepEqual((await project()).memory, []);
  await command('addProjectMemory', { projectId: 'agent-platform', text: 'Use pnpm' });
  assert.deepEqual(
    (await project()).memory.map((m) => m.text),
    ['Use pnpm'],
  );
});

test('plan mode holds back changes and effort reaches the model', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-plan-'));
  const inputs = [];
  const runtime = await createRuntime({
    directory,
    models: [{ id: 'test' }],
    auth: { token: async () => 'fake', status: async () => ({ connected: true }) },
    runners: { execute: async () => ({}) },
    generate: async function* (input) {
      inputs.push(input);
      yield { type: 'result', message: message([{ type: 'text', text: '1. Do it' }], 'stop') };
    },
  });
  t.after(() => runtime.close());
  const command = (action, input = {}) =>
    runtime.command({ action, client: 'plan-test', ...input });
  const { sessionId } = await command('createConversation', {
    requestId: 'plan-chat',
    projectId: 'agent-platform',
  });
  await command('claim', { sessionId });
  assert.deepEqual(await command('setChatOptions', { sessionId, plan: true, effort: 'high' }), {
    effort: 'high',
    plan: true,
  });
  await assert.rejects(command('setChatOptions', { sessionId, effort: 'max' }), /low, medium or high/);
  await command('start', { sessionId, requestId: 'p1', text: 'plan it', model: 'test' });
  await until(async () => inputs.length && !(await runtime.snapshot(sessionId)).sessions[0].control.busy);
  const [first] = inputs;
  assert.equal(first.modelSettings?.reasoningEffort, 'high');
  assert.match(JSON.stringify(first.prompt), /Plan mode is on/);
  assert.ok(!(first.tools ?? first.prompt?.tools ?? []).some((tool) => tool.name === 'write_file'));
  const session = (await runtime.snapshot(sessionId)).sessions[0];
  assert.equal(session.planMode, true);
  assert.equal(session.reasoningEffort, 'high');
});
