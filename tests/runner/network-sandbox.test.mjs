import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  allowedSite,
  allowlistProxy,
  networkSandbox,
  runNetworkBridge,
} from '../../packages/runner/src/network-sandbox.mjs';
import { executeRunner } from '../../packages/runner/src/index.mjs';

test('approved sites match exactly or by a leading wildcard', () => {
  assert.equal(allowedSite('registry.npmjs.org', ['registry.npmjs.org']), true);
  assert.equal(allowedSite('npmjs.org', ['registry.npmjs.org']), false);
  assert.equal(allowedSite('raw.githubusercontent.com', ['*.githubusercontent.com']), true);
  assert.equal(allowedSite('githubusercontent.com', ['*.githubusercontent.com']), false);
  assert.equal(allowedSite('evilgithubusercontent.com', ['*.githubusercontent.com']), false);
});

function exchange(path, text) {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    let output = '';
    socket.on('data', (chunk) => {
      output += chunk;
      if (output.includes('\r\n\r\n') && !output.startsWith('HTTP/1.1 200 Connection')) socket.end();
      if (output.includes('hello from upstream')) socket.end();
    });
    socket.on('error', reject).on('close', () => resolve(output));
    socket.write(text);
  });
}

test('the allowlist proxy opens tunnels only to approved sites', async () => {
  const upstream = createServer((socket) =>
    socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\n\r\nhello from upstream')),
  );
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok));
  const { port } = upstream.address();
  try {
    const proxy = await allowlistProxy(['localhost']);
    const allowed = await exchange(proxy.path, `CONNECT localhost:${port} HTTP/1.1\r\n\r\nGET / HTTP/1.1\r\n\r\n`);
    assert.match(allowed, /200 Connection Established[\s\S]*hello from upstream/);
    const refused = await exchange(proxy.path, 'CONNECT example.com:443 HTTP/1.1\r\n\r\n');
    assert.match(refused, /403 Forbidden[\s\S]*example\.com is not an approved site/);
    const plain = await exchange(proxy.path, `GET http://localhost:${port}/ HTTP/1.1\r\nHost: localhost\r\n\r\n`);
    assert.match(plain, /hello from upstream/);
  } finally {
    upstream.close();
  }
});

test('the bridge points proxy variables at itself and exits with its command', async () => {
  const proxy = await allowlistProxy(['example.org']);
  const source = `(${runNetworkBridge.toString()})(${JSON.stringify(proxy.path)}, 'echo "$HTTPS_PROXY $NO_PROXY"; exit 3')`;
  const child = spawn(process.execPath, ['-e', source]);
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  const code = await new Promise((ok) => child.on('exit', ok));
  assert.equal(code, 3);
  assert.match(output, /^http:\/\/127\.0\.0\.1:\d+ localhost,127\.0\.0\.1,::1/);
});

test('without internet the sandbox command is unchanged', async () => {
  assert.deepEqual(await networkSandbox({ mode: 'none', allowedDomains: [] }, 'true'), {
    args: [],
    run: ['/bin/sh', '-c', 'true'],
  });
  const shared = await networkSandbox({ mode: 'host', allowedDomains: [] }, 'true');
  assert.equal(shared.args[0], '--share-net');
  const listed = await networkSandbox({ mode: 'allowlist', allowedDomains: ['example.org'] }, 'true');
  assert.ok(!listed.args.includes('--share-net'));
  assert.deepEqual(listed.run.slice(0, 2), ['/convoy-node', '-e']);
});

const bwrap = spawnSync('bwrap', ['--unshare-all', '--ro-bind', '/', '/', 'true']).status === 0;

function execution(workspace, mode, allowedDomains) {
  const body = {
    version: 1,
    profileId: `edit/${mode === 'allowlist' ? 'sites' : 'on'}/never`,
    profileRevision: 1,
    envelope: {
      isolation: 'workspace',
      filesystem: { workspace: 'read-write', extraRoots: [], protectedPaths: [] },
      network: { mode, allowedDomains },
      credentials: { mode: 'none' },
      process: { commands: true, background: true, terminal: true },
    },
    approval: { reviewer: 'none', reads: 'allow', edits: 'allow', commands: 'allow', otherMutations: 'allow' },
  };
  const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return { version: 1, assignmentToken: 'test', workspace, policyDigest: digest, grant: { ...body, digest } };
}

test('contained agent commands reach only approved sites', { skip: !bwrap && 'bubblewrap is unavailable' }, async () => {
  const upstream = createServer((socket) =>
    socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok')),
  );
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok));
  const { port } = upstream.address();
  const workspace = await mkdtemp(join(tmpdir(), 'convoy-net-test-'));
  const get = (target, viaProxy) =>
    `/convoy-node -e ${JSON.stringify(
      `const u=new URL(process.env.HTTP_PROXY);const o=${viaProxy}?{host:u.hostname,port:u.port,path:${JSON.stringify(target)}}:${JSON.stringify(target)};` +
        `require('http').get(o,r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>console.log(r.statusCode,b))}).on('error',()=>console.log('failed'))`,
    )}`;
  const run = (command, sites) =>
    executeRunner({ action: 'tool', name: 'shell', workspace, args: { command }, accessMode: 'contained', execution: execution(workspace, 'allowlist', sites) });
  try {
    assert.match((await run(get(`http://localhost:${port}/`, true), ['localhost'])).output, /^200 ok$/m);
    assert.match((await run(get(`http://localhost:${port}/`, true), ['example.org'])).output, /^403 .*not an approved site/m);
    assert.match((await run(get(`http://127.0.0.1:${port}/`, false), ['localhost'])).output, /^failed$/m, 'no way out except the proxy');
    const shared = await executeRunner({ action: 'tool', name: 'shell', workspace, args: { command: 'test -r /etc/resolv.conf && echo named' }, accessMode: 'contained', execution: execution(workspace, 'host', []) });
    assert.match(shared.output, /named/, 'a shared network can look names up');
  } finally {
    upstream.close();
  }
});
