import { LSPClient, languageServerExtensions } from '@codemirror/lsp-client';
import type { Extension } from '@codemirror/state';
import { useEffect, useRef, useState } from 'react';
import { command, type CodePlugin } from '../../../shared/api/runtime';
import { errorMessage } from '../../../shared/lib/error';
import { pathOf, serversOf, uriOf, type FileServer } from './languages';
import { applyTextEdits, renameEverywhere } from './rename';
import { sanitizeHTML } from './sanitize';
import { normalizeSymbols, type CodeSymbol } from './symbols';
import { runnerTransport } from './transport';
import { CodeWorkspace, mapReadFiles, type Tabs } from './workspace';

type Position = { line: number; character: number };
/** An LSP diagnostic; severity 1 is an error, 2 a warning, 3 a note. */
export type Diagnostic = {
  range: { start: Position; end: Position };
  severity?: number;
  message: string;
  source?: string;
  code?: string | number;
};

/** What a server reported for one file, as the Problems panel lists it. */
export type FileProblems = { path: string; server: string; diagnostics: Diagnostic[] };

export type ServerState =
  { status: 'starting' | 'ready' } | { status: 'unavailable' | 'stopped'; message: string };

type Running = { client: LSPClient; rootUri: string; close: () => void };
type Control = <T>(run: (sessionId: string) => Promise<T>) => Promise<T>;

/**
 * The workspace's language servers, one per language and one for each plugin server, started
 * when a file they serve first opens. `extensionFor` gives an open file's editor its
 * connections to its servers.
 */
export function useLanguageServers({
  sessionId,
  withControl,
  tabs,
  activePath,
  plugins = [],
}: {
  /** Undefined while no workspace of your own is open; servers then don't run. */
  sessionId: string | undefined;
  withControl: Control;
  tabs: Tabs;
  activePath: string | undefined;
  /** What plugins add to Code here; their language servers run beside Convoy's own. */
  plugins?: CodePlugin[];
}) {
  const pluginsRef = useRef(plugins);
  pluginsRef.current = plugins;
  const serversFor = (path: string) => serversOf(path, pluginsRef.current);
  // How each server was started, so a restart opens the same one.
  const specs = useRef(new Map<string, FileServer>());
  const [states, setStates] = useState<Record<string, ServerState>>({});
  // Errors, warnings and notes by file URI, kept while their server runs.
  const [problems, setProblems] = useState<Record<string, FileProblems>>({});
  const running = useRef(new Map<string, Running>());
  const editorPlugins = useRef(new Map<string, Extension>());
  // The same list for a file while its servers don't change, so its editor isn't reconfigured.
  const fileExtensions = useRef(new Map<string, { keys: string; extensions: Extension[] }>());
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
    for (const key of editorPlugins.current.keys())
      if (key.startsWith(`${server}:`)) editorPlugins.current.delete(key);
    setProblems((current) =>
      Object.fromEntries(Object.entries(current).filter(([, file]) => file.server !== server)),
    );
  }
  async function start(spec: FileServer) {
    const server = spec.key;
    specs.current.set(server, spec);
    const started = generation.current;
    const stale = () => started !== generation.current;
    setStates((current) => ({ ...current, [server]: { status: 'starting' } }));
    try {
      const opened = (
        await control.current((id) =>
          command('openLanguageServer', { sessionId: id, ...spec.open }),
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
          extensions: [
            ...languageServerExtensions(),
            renameEverywhere(async (uri, edits) => {
              const path = pathOf(opened.rootUri, uri);
              const languageId =
                path && serversFor(path).find((item) => item.key === server)?.languageId;
              if (!path || !languageId) return;
              const text = await tabsRef.current.edit(path, (old) => applyTextEdits(old, edits));
              const workspace = running.current.get(server)?.client.workspace;
              if (text !== undefined)
                (workspace as CodeWorkspace | undefined)?.setText(uri, languageId, text);
            }),
          ],
          // Every file's diagnostics also feed the Problems panel; squiggles still draw them.
          notificationHandlers: {
            'textDocument/publishDiagnostics': (
              _client,
              params: { uri: string; diagnostics: Diagnostic[] },
            ) => {
              const path = pathOf(opened.rootUri, params.uri);
              const shown = params.diagnostics.filter((item) => (item.severity ?? 1) <= 3);
              if (path && !stale())
                setProblems((current) => {
                  const { [params.uri]: _old, ...rest } = current;
                  return shown.length
                    ? { ...rest, [params.uri]: { path, server, diagnostics: shown } }
                    : rest;
                });
              return false;
            },
          },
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

  // A file of a new language starts its servers; one that stopped waits to be restarted.
  const servers = activePath ? serversFor(activePath) : [];
  const wanted = servers.map((item) => item.key).join(' ');
  useEffect(() => {
    if (!sessionId) return;
    for (const spec of servers) {
      if (requested.current.has(spec.key)) continue;
      requested.current.add(spec.key);
      void start(spec);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, wanted]);
  // Another workspace, or leaving Code, stops them all.
  useEffect(
    () => () => {
      generation.current++;
      requested.current.clear();
      for (const key of [...running.current.keys()]) forget(key);
      specs.current.clear();
      setStates({});
      setProblems({});
    },
    [sessionId],
  );

  /** The running servers of a file, Convoy's own first. */
  const runningFor = (path: string) =>
    serversFor(path).flatMap((spec) => {
      const found = running.current.get(spec.key);
      return found ? [{ spec, found }] : [];
    });

  /** Opens a file at a position a server reported, as clicking a problem or symbol does. */
  async function reveal(path: string, at: Position) {
    const found = runningFor(path)[0]?.found;
    if (!found) return tabsRef.current.open(path);
    const view = await found.client.workspace.displayFile(uriOf(found.rootUri, path));
    if (!view) return;
    const { doc } = view.state;
    const line = doc.line(Math.min(at.line + 1, doc.lines));
    const anchor = Math.min(line.from + at.character, line.to);
    view.dispatch({ selection: { anchor }, scrollIntoView: true });
  }

  return {
    states,
    problems,
    reveal,
    /** A tab closed: its servers read the file from the workspace again. */
    closed(path: string) {
      for (const { found } of runningFor(path))
        (found.client.workspace as CodeWorkspace).forget(uriOf(found.rootUri, path));
    },
    /** The open file's symbols from its first server that has them; empty when none does. */
    async symbolsOf(path: string): Promise<CodeSymbol[]> {
      const found = runningFor(path).find(
        ({ found }) => found.client.serverCapabilities?.documentSymbolProvider,
      )?.found;
      if (!found) return [];
      found.client.sync();
      return normalizeSymbols(
        await found.client.request('textDocument/documentSymbol', {
          textDocument: { uri: uriOf(found.rootUri, path) },
        }),
      );
    },
    /** The active file's servers, Convoy's own first, for the status bar. */
    servers,
    restart(key: string) {
      const spec = specs.current.get(key);
      forget(key);
      if (spec) void start(spec);
    },
    extensionFor(path: string): Extension[] {
      const ready = runningFor(path).filter(({ spec }) => states[spec.key]?.status === 'ready');
      const keys = ready.map(({ spec }) => spec.key).join(' ');
      const cached = fileExtensions.current.get(path);
      if (
        cached?.keys === keys &&
        ready.every(({ spec }) => editorPlugins.current.has(`${spec.key}:${path}`))
      )
        return cached.extensions;
      const extensions = ready.map(({ spec, found }) => {
        const key = `${spec.key}:${path}`;
        let plugin = editorPlugins.current.get(key);
        if (!plugin) {
          plugin = found.client.plugin(uriOf(found.rootUri, path), spec.languageId);
          editorPlugins.current.set(key, plugin);
        }
        return plugin;
      });
      fileExtensions.current.set(path, { keys, extensions });
      return extensions;
    },
  };
}
