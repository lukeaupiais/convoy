import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeRunner } from '../../packages/runner/src/runner-agent.mjs';

async function app(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port };
}

test('A preview request reaches the app on the runner and comes back whole', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'convoy-preview-'));
  const seen = [];
  const { server, port } = await app((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, host: req.headers.host, upgrade: req.headers.upgrade, body });
      res.writeHead(201, { 'Content-Type': 'text/plain', 'Set-Cookie': 'a=1' });
      res.end('hello');
    });
  });
  t.after(() => server.close());
  const result = await executeRunner({
    action: 'preview_fetch',
    workspace,
    port,
    method: 'POST',
    path: '/login?next=/billing',
    headers: { 'content-type': 'text/plain', Host: 'evil' },
    body: Buffer.from('form').toString('base64'),
    accessMode: 'trusted',
  });
  assert.equal(result.status, 201);
  assert.equal(Buffer.from(result.body, 'base64').toString(), 'hello');
  assert.deepEqual(result.headers.find(([name]) => name === 'Set-Cookie'), ['Set-Cookie', 'a=1']);
  assert.equal(result.headers.some(([name]) => /^(connection|transfer-encoding)$/i.test(name)), false);
  assert.deepEqual(seen, [
    { method: 'POST', url: '/login?next=/billing', host: `localhost:${port}`, upgrade: undefined, body: 'form' },
  ]);
});

test('Previews refuse contained runners, bad input, closed ports and oversized answers', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'convoy-preview-'));
  const request = (extra) => executeRunner({ action: 'preview_fetch', workspace, accessMode: 'trusted', ...extra });
  await assert.rejects(
    executeRunner({ action: 'preview_fetch', workspace, port: 3000 }),
    /full access/,
  );
  await assert.rejects(request({ port: 0 }), /port/);
  await assert.rejects(request({ port: 3000, path: 'http://example.com/' }), /Invalid preview path/);
  await assert.rejects(request({ port: 3000, method: 'CONNECT' }), /method/);
  const closed = await app(() => {});
  const closedPort = closed.port;
  await new Promise((resolve) => closed.server.close(resolve));
  await assert.rejects(request({ port: closedPort }), new RegExp(`Nothing is running on port ${closedPort}`));
  const big = await app((req, res) => res.end(Buffer.alloc(6 * 1024 * 1024)));
  t.after(() => big.server.close());
  await assert.rejects(request({ port: big.port }), /larger than 5 MB/);
});
