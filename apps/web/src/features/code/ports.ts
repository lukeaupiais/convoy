/** A local address a dev server printed, such as http://localhost:5173/ — VS Code's port detection. */
export type LocalAddress = { port: number; path: string };

const ADDRESS =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(\/[^\s'"<>`)\]]*)?/g;
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Every local address in a piece of terminal text, with colours and other escapes removed. */
export function localAddresses(text: string): LocalAddress[] {
  const found: LocalAddress[] = [];
  for (const match of text.replace(ESCAPES, '').matchAll(ADDRESS)) {
    const port = Number(match[1]);
    if (port >= 1 && port <= 65535) found.push({ port, path: match[2] || '/' });
  }
  return found;
}

/**
 * Finds addresses in streamed terminal output. Output arrives in pieces that can cut an
 * address in two, so the end of each piece is kept and read again with the next one.
 */
export function portScanner(onAddress: (address: LocalAddress) => void) {
  const decoder = new TextDecoder();
  let tail = '';
  const seen = new Set<number>();
  return (bytes: Uint8Array) => {
    const text = tail + decoder.decode(bytes, { stream: true });
    const lastLine = text.lastIndexOf('\n');
    const complete = lastLine < 0 ? '' : text.slice(0, lastLine);
    tail = (lastLine < 0 ? text : text.slice(lastLine + 1)).slice(-500);
    for (const address of localAddresses(complete)) {
      if (seen.has(address.port)) continue;
      seen.add(address.port);
      onAddress(address);
    }
  };
}
