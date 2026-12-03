import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';
import {
  LanguageServerSupervisor,
  frame,
  messageReader,
  resolveLanguageServer,
} from '../../packages/runner/src/language-servers.mjs';

test('Messages are split by their Content-Length headers, across chunks and in one chunk', () => {
  const seen = [];
  const read = messageReader((message) => seen.push(message), assert.fail);
  const both = Buffer.from(frame('{"a":"é"}') + frame('{"b":2}'));
  read(both.subarray(0, 7));
  read(both.subarray(7, 22));
  read(both.subarray(22));
  assert.deepEqual(seen, ['{"a":"é"}', '{"b":2}']);
});

test('A server nobody reads from stops, and a read waits for the next message', async (t) => {
  const servers = new LanguageServerSupervisor({ idleMs: 1000 });
  t.after(() => servers.close());
  // A stand-in server that answers every message with the same body.
  const echo = `process.stdin.on('data', (c) => process.stdout.write(c));`;
  const { serverId } = servers.start({
    owner: 'w', language: 'typescript', command: process.execPath, args: ['-e', echo], rootUri: 'file:///w',
  });
  assert.throws(() => servers.get(serverId, 'other'), /isn’t running/);
  const waiting = servers.read(serverId, 'w', 0, 5000);
  servers.send(serverId, 'w', ['{"id":1}']);
  const read = await waiting;
  assert.deepEqual(read.messages, ['{"id":1}']);
  assert.equal(read.cursor, 1);
  // Reading past a message lets it go.
  servers.send(serverId, 'w', ['{"id":2}']);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual((await servers.read(serverId, 'w', 1)).messages, ['{"id":2}']);
  assert.equal(servers.servers.get(serverId).messages.length, 1);
  servers.stopIdle(Date.now() + 5000);
  assert.throws(() => servers.get(serverId, 'w'), /isn’t running/);
});

test('A language without an installed server reports it rather than failing', async () => {
  assert.equal(await resolveLanguageServer('rust', ''), undefined);
  await assert.rejects(resolveLanguageServer('cobol', ''), /no language server for cobol/);
});

test('The TypeScript server Convoy ships answers in the workspace', { timeout: 60_000 }, async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'convoy-lsp-'));
  await writeFile(join(workspace, 'a.ts'), 'export const answer: number = "no";\n');
  const started = await executeRunner({
    action: 'language_start',
    workspace,
    language: 'typescript',
    accessMode: 'trusted',
  });
  t.after(() => executeRunner({ action: 'language_stop', workspace, serverId: started.serverId }).catch(() => {}));
  assert.equal(started.state, 'running');
  assert.equal(started.rootUri, pathToFileURL(workspace).href);
  const uri = `${started.rootUri}/a.ts`;
  await executeRunner({
    action: 'language_send',
    workspace,
    serverId: started.serverId,
    messages: [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { processId: null, rootUri: started.rootUri, capabilities: { textDocument: { publishDiagnostics: {} } } } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }),
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'textDocument/didOpen',
        params: { textDocument: { uri, languageId: 'typescript', version: 1, text: 'export const answer: number = "no";\n' } },
      }),
    ],
  });
  let cursor = 0;
  let initialized;
  let diagnostics;
  while (!diagnostics) {
    const read = await executeRunner({ action: 'language_read', workspace, serverId: started.serverId, cursor, waitMs: 20_000 });
    assert.equal(read.state, 'running', read.error);
    cursor = read.cursor;
    for (const message of read.messages.map((value) => JSON.parse(value))) {
      if (message.id === 1) initialized = message.result;
      if (message.method === 'textDocument/publishDiagnostics' && message.params.diagnostics.length)
        diagnostics = message.params;
    }
  }
  assert.ok(initialized.capabilities.completionProvider);
  assert.equal(diagnostics.uri, uri);
  assert.match(diagnostics.diagnostics[0].message, /not assignable to type 'number'/);
});
