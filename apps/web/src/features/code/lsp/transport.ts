import type { Transport } from '@codemirror/lsp-client';
import { command } from '../../../shared/api/runtime';

type Control = <T>(run: (sessionId: string) => Promise<T>) => Promise<T>;

/**
 * Answers the server's own requests that CodeMirror's client doesn't: settings come back
 * empty, so servers use their defaults, and capability and progress registrations succeed.
 */
function answer(message: { id: unknown; method: string; params?: { items?: unknown[] } }) {
  if (message.method === 'workspace/configuration')
    return { result: (message.params?.items ?? []).map(() => null) };
  if (
    [
      'client/registerCapability',
      'client/unregisterCapability',
      'window/workDoneProgress/create',
      'workspace/diagnostic/refresh',
      'workspace/semanticTokens/refresh',
      'workspace/inlayHint/refresh',
    ].includes(message.method)
  )
    return { result: null };
  return undefined;
}

/**
 * Carries LSP messages between CodeMirror's client and a server on the runner. Messages sent
 * in the same moment travel together; a read waits on the runner until the server says
 * something, so answers arrive as soon as they exist.
 */
export function runnerTransport(
  serverId: string,
  withControl: Control,
  stopped: (error: string) => void,
): Transport & { close: () => void } {
  const handlers = new Set<(value: string) => void>();
  let queue: string[] = [];
  let sending = Promise.resolve();
  let live = true;
  const fail = (caught: unknown) => {
    if (!live) return;
    live = false;
    stopped(caught instanceof Error ? caught.message : String(caught));
  };
  function flush() {
    const messages = queue.splice(0, 64);
    if (!messages.length || !live) return;
    sending = sending
      .then(() =>
        withControl((sessionId) =>
          command('sendLanguageServer', { sessionId, serverId, messages }),
        ),
      )
      .then(() => (queue.length ? flush() : undefined), fail);
  }
  function send(message: string) {
    queue.push(message);
    if (queue.length === 1) queueMicrotask(flush);
  }
  void (async () => {
    let cursor = 0;
    while (live) {
      const read = (
        await withControl((sessionId) =>
          command('readLanguageServer', { sessionId, serverId, cursor, waitMs: 20_000 }),
        )
      ).result;
      if (!live) return;
      cursor = read.cursor;
      for (const text of read.messages) {
        const message = JSON.parse(text);
        const reply = 'id' in message && 'method' in message ? answer(message) : undefined;
        if (reply) send(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }));
        else handlers.forEach((handler) => handler(text));
      }
      if (read.state !== 'running') throw new Error(read.error ?? 'The language server stopped.');
    }
  })().catch(fail);
  return {
    send,
    subscribe: (handler) => void handlers.add(handler),
    unsubscribe: (handler) => void handlers.delete(handler),
    close() {
      live = false;
      void withControl((sessionId) => command('stopLanguageServer', { sessionId, serverId })).catch(
        () => {},
      );
    },
  };
}
