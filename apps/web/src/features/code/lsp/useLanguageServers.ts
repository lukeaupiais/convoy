import { LSPClient, languageServerExtensions } from '@codemirror/lsp-client';
import type { Extension } from '@codemirror/state';
import { useEffect, useRef, useState } from 'react';
import { command } from '../../../shared/api/runtime';
import { errorMessage } from '../../../shared/lib/error';
import { languageOf, uriOf } from './languages';
import { sanitizeHTML } from './sanitize';
import { runnerTransport } from './transport';
import { CodeWorkspace, mapReadFiles, type Tabs } from './workspace';

export type ServerState =
  { status: 'starting' | 'ready' } | { status: 'unavailable' | 'stopped'; message: string };

type Running = { client: LSPClient; rootUri: string; close: () => void };
type Control = <T>(run: (sessionId: string) => Promise<T>) => Promise<T>;

/**
 * The workspace's language servers, one per language, started when a file of that language
 * first opens. `extensionFor` gives an open file's editor its connection to its server.
 */
export function useLanguageServers({
  sessionId,
  withControl,
  tabs,
  activePath,
}: {
  /** Undefined while no workspace of your own is open; servers then don't run. */
  sessionId: string | undefined;
  withControl: Control;
  tabs: Tabs;
  activePath: string | undefined;
}) {
  const [states, setStates] = useState<Record<string, ServerState>>({});
  const running = useRef(new Map<string, Running>());
  const plugins = useRef(new Map<string, Extension>());
  const control = useRef(withControl);
  control.current = withControl;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const generation = useRef(0);
  // Servers asked for in this workspace, so each starts once until restarted.
  const requested = useRef(new Set<string>());

  function forget(server: string) {
    running.current.get(server)?.close();
    running.current.delete(server);
    for (const key of plugins.current.keys())
      if (key.startsWith(`${server}:`)) plugins.current.delete(key);
  }
  async function start(server: string) {
    const started = generation.current;
    const stale = () => started !== generation.current;
    setStates((current) => ({ ...current, [server]: { status: 'starting' } }));
    try {
      const opened = (
        await control.current((id) =>
          command('openLanguageServer', { sessionId: id, language: server }),
        )
      ).result;
      if (stale()) return;
      if (opened.state === 'unavailable') {
        setStates((current) => ({
          ...current,
          [server]: {
            status: 'unavailable',
            message: 'No language server is installed for this language.',
          },
        }));
        return;
      }
      const transport = runnerTransport(
        opened.serverId,
        (run) => control.current(run),
        (message) => {
          if (stale()) return;
          forget(server);
          setStates((current) => ({ ...current, [server]: { status: 'stopped', message } }));
        },
      );
      const client = mapReadFiles(
        new LSPClient({
          rootUri: opened.rootUri,
          timeout: 10_000,
          sanitizeHTML,
          workspace: (owner) => new CodeWorkspace(owner, opened.rootUri, tabsRef.current),
          extensions: languageServerExtensions(),
        }),
      ).connect(transport);
      running.current.set(server, {
        client,
        rootUri: opened.rootUri,
        close: () => {
          client.disconnect();
          transport.close();
        },
      });
      setStates((current) => ({ ...current, [server]: { status: 'ready' } }));
    } catch (caught) {
      if (!stale())
        setStates((current) => ({
          ...current,
          [server]: { status: 'stopped', message: errorMessage(caught) },
        }));
    }
  }

  // A file of a new language starts its server; one that stopped waits to be restarted.
  const server = activePath ? languageOf(activePath)?.server : undefined;
  useEffect(() => {
    if (!sessionId || !server || requested.current.has(server)) return;
    requested.current.add(server);
    void start(server);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, server]);
  // Another workspace, or leaving Code, stops them all.
  useEffect(
    () => () => {
      generation.current++;
      requested.current.clear();
      for (const key of [...running.current.keys()]) forget(key);
      setStates({});
    },
    [sessionId],
  );

  return {
    states,
    /** The active file's server, for the status bar. */
    server,
    restart(name: string) {
      forget(name);
      void start(name);
    },
    extensionFor(path: string): Extension | undefined {
      const language = languageOf(path);
      const found = language && running.current.get(language.server);
      if (!language || !found || states[language.server]?.status !== 'ready') return undefined;
      const key = `${language.server}:${path}`;
      let plugin = plugins.current.get(key);
      if (!plugin) {
        plugin = found.client.plugin(uriOf(found.rootUri, path), language.languageId);
        plugins.current.set(key, plugin);
      }
      return plugin;
    },
  };
}
