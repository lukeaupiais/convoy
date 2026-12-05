import { createServer, connect } from 'node:net';
import { lstat, mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Internet for contained agent commands. `host` shares the runner's network.
 * `allowlist` keeps the sandbox off the network: its only way out is a proxy
 * on a Unix socket, which the runner serves and which opens connections only
 * to approved sites. A bridge inside the sandbox puts that socket on a local
 * port and points the usual proxy variables at it.
 */

/** Files that name lookup and TLS need, bound read-only when they exist. */
const networkFiles = [
  '/etc/resolv.conf',
  '/etc/hosts',
  '/etc/nsswitch.conf',
  '/etc/host.conf',
  '/etc/gai.conf',
  '/etc/ssl',
  '/etc/ca-certificates',
  '/etc/pki',
];

export function allowedSite(host, sites) {
  const name = String(host).toLowerCase().replace(/\.$/, '');
  return sites.some((site) =>
    site.startsWith('*.') ? name.endsWith(site.slice(1)) && name.length > site.length - 1 : name === site,
  );
}

const denied = (host) =>
  `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n${host} is not an approved site for this agent. Ask for access to it in the chat.\n`;

function serveAllowlist(socket, sites) {
  let head = Buffer.alloc(0);
  socket.on('error', () => socket.destroy());
  const onData = (chunk) => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf('\r\n\r\n');
    if (end < 0) {
      if (head.length > 16384) socket.destroy();
      return;
    }
    socket.off('data', onData);
    const [method = '', target = ''] = head.subarray(0, head.indexOf('\r\n')).toString('latin1').split(' ');
    let host;
    let port;
    if (method === 'CONNECT') {
      const match = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target);
      host = match?.[1];
      port = Number(match?.[2]);
    } else {
      try {
        const url = new URL(target);
        if (url.protocol === 'http:') {
          host = url.hostname;
          port = Number(url.port || 80);
        }
      } catch {}
    }
    if (!host || !port || !allowedSite(host, sites)) {
      socket.end(denied(host ?? 'That address'));
      return;
    }
    const upstream = connect(port, host);
    const close = () => {
      socket.destroy();
      upstream.destroy();
    };
    upstream.on('error', close);
    socket.on('close', close);
    upstream.on('connect', () => {
      if (method === 'CONNECT') {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        upstream.write(head.subarray(end + 4));
      } else upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
  };
  socket.on('data', onData);
}

const proxies = new Map();

/** The Unix socket of a proxy that reaches only `sites`, shared by commands with the same list. */
export function allowlistProxy(sites) {
  const key = [...sites].sort().join(' ');
  if (!proxies.has(key))
    proxies.set(
      key,
      (async () => {
        const directory = await mkdtemp(join(tmpdir(), 'convoy-net-'));
        const path = join(directory, 'proxy.sock');
        const server = createServer((socket) => serveAllowlist(socket, sites));
        await new Promise((ok, fail) => server.once('error', fail).listen(path, ok));
        server.unref();
        return { directory, path };
      })().catch((error) => {
        proxies.delete(key);
        throw error;
      }),
    );
  return proxies.get(key);
}

/**
 * Runs inside the sandbox: listens on a local port, forwards each connection
 * to the proxy socket, then runs the command with the proxy variables set.
 * It is self-contained so it can be passed to `node -e` as source.
 */
export async function runNetworkBridge(socketPath, command) {
  const net = await import('node:net');
  const { spawn } = await import('node:child_process');
  const server = net.createServer((client) => {
    const upstream = net.connect(socketPath);
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('error', close).on('close', close);
    upstream.on('error', close).on('close', close);
    client.pipe(upstream).pipe(client);
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const proxy = `http://127.0.0.1:${server.address().port}`;
  const local = 'localhost,127.0.0.1,::1';
  const env = { ...process.env, NODE_USE_ENV_PROXY: '1', NO_PROXY: local, no_proxy: local };
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) env[name] = env[name.toLowerCase()] = proxy;
  const child = spawn('/bin/sh', ['-c', command], { stdio: 'inherit', env });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code, signal) => process.exit(code ?? 128 + (signal === 'SIGKILL' ? 9 : 15)));
}

/**
 * bwrap arguments for a grant's network, and the program that runs `command`.
 * Without a network grant the sandbox keeps no network, as before.
 */
export async function networkSandbox(network, command, standalone) {
  const mode = network?.mode;
  if (mode !== 'host' && mode !== 'allowlist') return { args: [], run: ['/bin/sh', '-c', command] };
  const args = mode === 'host' ? ['--share-net'] : [];
  for (const path of networkFiles) {
    try {
      await lstat(path);
      args.push('--ro-bind', await realpath(path), path);
    } catch {}
  }
  if (mode === 'host') return { args, run: ['/bin/sh', '-c', command] };
  const proxy = await allowlistProxy(network.allowedDomains ?? []);
  args.push('--ro-bind', proxy.directory, '/run/convoy-net', '--ro-bind', process.execPath, '/convoy-node');
  const socket = '/run/convoy-net/proxy.sock';
  return {
    args,
    run: standalone
      ? ['/convoy-node', '--network-bridge', socket, command]
      : ['/convoy-node', '-e', `(${runNetworkBridge.toString()})(${JSON.stringify(socket)}, ${JSON.stringify(command)})`],
  };
}
