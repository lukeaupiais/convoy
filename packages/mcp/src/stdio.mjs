import { createInterface } from 'node:readline';

/**
 * Serves an MCP server over stdio: one JSON-RPC message per line in, one per line out.
 * Anything that is not protocol goes to stderr, because stdout belongs to the client.
 */
export function serveStdio(server, { input = process.stdin, output = process.stdout } = {}) {
  const lines = createInterface({ input, crlfDelay: Infinity });
  const pending = new Set();
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      output.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } })}\n`,
      );
      return;
    }
    const work = server.handle(message).then((response) => {
      if (response) output.write(`${JSON.stringify(response)}\n`);
    });
    pending.add(work);
    work.finally(() => pending.delete(work));
  });
  return new Promise((resolve) =>
    lines.on('close', () => Promise.allSettled([...pending]).then(() => resolve())),
  );
}
