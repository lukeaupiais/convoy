import { Blocks, CircleX, Files, Globe, Network, Search, TriangleAlert, X } from 'lucide-react';
import type { Extension as EditorExtension } from '@codemirror/state';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  command,
  type BranchSync,
  type CodePlugin,
  type CodeTrust,
  type RuntimeState,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { TrustDialog } from './TrustDialog';
import { OpenCode, type RecentFolder } from './OpenCode';
import { FolderPicker } from './FolderPicker';
import { createPortal } from 'react-dom';
import { BranchMenu, type AgentBranch, type Viewed, type Worktree } from './BranchMenu';
import { Breadcrumbs } from './Breadcrumbs';
import { CodeEditor, type Cursor } from './CodeEditor';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { DiffView } from './DiffView';
import { originalText } from './original';
import { ExtensionPage } from './ExtensionPage';
import { ExtensionsView, type ExtensionActions } from './ExtensionsView';
import { FileIcon } from './FileIcon';
import { Explorer, type FileChange } from './Explorer';
import { PreviewPane } from './PreviewPane';
import { PluginOutput, type PluginRun } from './PluginOutput';
import { SystemPane, type PluginViewSource } from './SystemPane';
import { QuickInput } from './QuickInput';
import { SearchView } from './SearchView';
import { SettingsPage } from './SettingsPage';
import { detectIndentation, readSettings, writeSettings, type CodeSettings } from './settings';
import { replaceAll, searchPattern, type SearchQuery } from './search';
import { SourceControl } from './SourceControl';
import { Outline } from './Outline';
import { ProblemsView, problemCounts } from './ProblemsView';
import { flatten, kindNames } from './lsp/symbols';
import { TerminalPanel, type PanelView } from './TerminalPanel';
import { ThemePicker } from './ThemePicker';
import { registerLanguageCommands } from './lsp/commands';
import { useLanguageServers } from './lsp/useLanguageServers';
import { changes as parseChanges, treeLetters, type Change } from './changes';
import { activeEditor, registerCodeCommand, setSymbolProvider } from './commands';
import { keyLabel, registerEditorCommands } from './editor-commands';
import {
  catalog,
  enabledThemes,
  loadEnabled,
  loadIcons,
  readInstalled,
  readTheme,
  writeInstalled,
  writeTheme,
  type Installed,
} from './extensions';
import type { IconFor } from './file-icons';
import {
  fileTree,
  movedPath,
  parentFolders,
  staleFolder,
  within,
  type FolderEntry,
} from './file-tree';
import type { LocalAddress } from './ports';
import { fromDisk, toDisk, type LineEnding } from './line-endings';
import './code.css';

/**
 * An open file: what was last read or saved, and the text being edited. `version` counts
 * changes made outside the editor, such as Replace All, which reopen it with the new text.
 */
type Tab = {
  path: string;
  text: string;
  hash: string;
  draft: string;
  /** The file's own line breaks, which the editor's `\n` text gets back when saved. */
  eol: LineEnding;
  version?: number;
};

/** A file just read, unedited, with `\n` line breaks as the editor keeps them. */
function tabOf(path: string, file: { text: string; hash: string }): Tab {
  const read = fromDisk(file.text);
  return { path, hash: file.hash, ...read, draft: read.text };
}

/** The project's repository as VS Code shows it: a file tree, editor tabs and a status bar. */
export function CodePage({
  projectId,
  runtimeAvailable,
  state,
}: {
  projectId: string;
  runtimeAvailable: boolean;
  state?: RuntimeState;
}) {
  // The folder you picked to open; until then, the one you had open last.
  const [folderId, setFolderId] = useState<string>();
  // Open code shows when the project has no folder yet, or when you ask for another one.
  const [choosing, setChoosing] = useState(false);
  const [recent, setRecent] = useState<RecentFolder[]>([]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('code-context-slot')), []);
  const computer = (runnerId: string) => {
    const runner = state?.runners.find((value) => value.id === runnerId);
    return (
      state?.environments.find((value) => value.id === runner?.environmentId)?.name ??
      runner?.name ??
      ''
    );
  };
  function openFolder(runnerId: string) {
    setChoosing(false);
    setFolderId(runnerId);
    setWorkspace(undefined);
    setViewing(undefined);
  }
  const [workspace, setWorkspace] = useState<{
    runnerId: string;
    sessionId: string;
    branch: string;
    folder: string;
    trust: CodeTrust;
  }>();
  // "Trust this folder?" shows once a visit; Browse only keeps it closed until asked again.
  const [asking, setAsking] = useState(true);
  const [agentBranches, setAgentBranches] = useState<AgentBranch[]>([]);
  // What plugins add to Code in this folder (views, palette commands, language servers).
  const [codePlugins, setCodePlugins] = useState<CodePlugin[]>([]);
  async function trustFolder() {
    const opened = (await command('trustCode', { projectId, trusted: true })).result;
    setWorkspace((current) => current && { ...current, trust: opened.trust });
    setAsking(false);
  }
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  // An agent's branch or another worktree opened from the branch picker, read-only; otherwise your own workspace.
  const [viewing, setViewing] = useState<Viewed>();
  // A folder you haven't trusted yet can only be browsed: no edits, terminal or language servers.
  const browsing = workspace?.trust === 'ask';
  const readOnly = !!viewing || browsing;
  // Each folder's entries, loaded when it is first opened as VS Code's explorer does; the root is ''.
  const [listings, setListings] = useState(new Map<string, FolderEntry[]>());
  const listingsRef = useRef(listings);
  listingsRef.current = listings;
  const tabsRef = useRef<Tab[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [folders, setFolders] = useState(new Set<string>());
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const [tabs, setTabs] = useState<Tab[]>([]);
  tabsRef.current = tabs;
  const [active, setActive] = useState<string>();
  const [error, setError] = useState('');
  const [changes, setChanges] = useState<Change[]>([]);
  const [sync, setSync] = useState<BranchSync>();
  const [sidebar, setSidebar] = useState<'files' | 'search' | 'extensions'>('files');
  const [searchFocus, setSearchFocus] = useState({ replace: false });
  const showSearch = (replace: boolean) => {
    setSidebar('search');
    setSearchFocus({ replace });
  };
  const [installed, setInstalled] = useState<Installed>(readInstalled);
  const [loaded, setLoaded] = useState<EditorExtension[]>([]);
  // One extension page at a time, as VS Code's preview tab; it is active when `active` names it.
  const [extensionTab, setExtensionTab] = useState<string>();
  useEffect(() => {
    let live = true;
    void loadEnabled(installed).then((next) => live && setLoaded(next));
    return () => {
      live = false;
    };
  }, [installed]);
  const [icons, setIcons] = useState<IconFor>();
  useEffect(() => {
    let live = true;
    // A function in state must be wrapped, or React calls it as an updater.
    void loadIcons(installed).then((next) => live && setIcons(() => next));
    return () => {
      live = false;
    };
  }, [installed]);
  const [themeId, setThemeId] = useState(readTheme);
  // While Select Color Theme is open, the theme under the cursor; `null` previews Convoy Dark.
  const [preview, setPreview] = useState<string | null>();
  const [picking, setPicking] = useState(false);
  const themes = useMemo(() => enabledThemes(installed), [installed]);
  const [colorTheme, setColorTheme] = useState<EditorExtension>();
  useEffect(() => {
    const id = preview === undefined ? themeId : (preview ?? undefined);
    const chosen = themes.find(({ theme }) => theme.id === id)?.theme;
    let live = true;
    if (!chosen) setColorTheme(undefined);
    else
      void chosen
        .load()
        .then((loadedTheme) => live && setColorTheme(loadedTheme))
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [themeId, preview, themes]);
  function closePicker(id: string | undefined, keep: boolean) {
    if (keep) {
      setThemeId(id);
      writeTheme(id);
    }
    setPreview(undefined);
    setPicking(false);
  }
  function changeInstalled(change: (current: Installed) => Installed) {
    setInstalled((current) => {
      const next = change(current);
      writeInstalled(next);
      return next;
    });
  }
  const extensionActions: ExtensionActions = {
    install: (id) => {
      changeInstalled((current) => ({ ...current, [id]: { enabled: true } }));
      // As in VS Code, installing a theme asks which of its colours to use.
      if (catalog.find((value) => value.id === id)?.themes) setPicking(true);
    },
    selectTheme: () => setPicking(true),
    setEnabled: (id, enabled) => changeInstalled((current) => ({ ...current, [id]: { enabled } })),
    uninstall: (id) =>
      changeInstalled((current) => {
        const { [id]: _removed, ...rest } = current;
        return rest;
      }),
  };
  function showExtension(id: string) {
    setExtensionTab(id);
    setActive(`extension:${id}`);
  }
  const [settings, setSettings] = useState<CodeSettings>(readSettings);
  const [cursor, setCursor] = useState<Cursor>();
  // A file open in a second editor group to the right (⌘\\), sharing its tab's text.
  const [split, setSplit] = useState<string>();
  const changeSettings = (change: (current: CodeSettings) => CodeSettings) =>
    setSettings((current) => {
      const next = change(current);
      writeSettings(next);
      return next;
    });
  // The Settings tab, open beside the files when `settingsOpen`; active when `active` names it.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = () => {
    setSettingsOpen(true);
    setActive('settings:');
  };
  function closeSettings() {
    if (active === 'settings:') setActive(tabs.at(-1)?.path);
    setSettingsOpen(false);
  }
  // One diff open at a time, as VS Code's preview tab: HEAD against the working tree.
  const [diffTab, setDiffTab] = useState<{ path: string; original: string; modified: string }>();
  async function openChanges(path: string) {
    const letter = changes.find((change) => change.path === path)?.letter;
    if (!letter || viewing) return showInTree(path);
    setError('');
    try {
      const review = (await withControl((sessionId) => command('diff', { sessionId }))).result;
      const modified =
        letter === 'D'
          ? ''
          : (await withControl((sessionId) => command('readFile', { sessionId, path }))).result
              .text;
      const original =
        letter === 'U' || letter === 'A' ? '' : originalText(review.diff, path, modified);
      if (original === undefined || review.truncated) {
        setError(`Couldn’t show the changes to ${path}; opening the file instead.`);
        return showInTree(path);
      }
      setDiffTab({ path, original, modified });
      setActive('diff:');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  function closeDiff() {
    if (active === 'diff:') setActive(tabs.at(-1)?.path);
    setDiffTab(undefined);
  }
  function closeExtension() {
    if (active === `extension:${extensionTab}`) setActive(tabs.at(-1)?.path);
    setExtensionTab(undefined);
  }
  // Ports servers printed in the terminal, the one being previewed, and the one just noticed.
  const [ports, setPorts] = useState<number[]>([]);
  const [appPreview, setAppPreview] = useState<LocalAddress>();
  // The System view: the workspace's system viewer beside the code, following the cursor.
  const [systemView, setSystemView] = useState(false);
  // A view a plugin serves, shown in the same place as the System view.
  const [pluginView, setPluginView] = useState<PluginViewSource>();
  const pluginViews = useMemo(
    () =>
      codePlugins.flatMap((plugin) =>
        plugin.views.map((view) => ({
          pluginId: plugin.pluginId,
          view: view.id,
          title: view.title,
          name: plugin.name,
          label: `${plugin.name}: ${view.title}`,
        })),
      ),
    [codePlugins],
  );
  function togglePluginView(source: PluginViewSource) {
    setSystemView(false);
    setPluginView((shown) =>
      shown?.pluginId === source.pluginId && shown.view === source.view ? undefined : source,
    );
  }
  // A plugin's palette commands call its tools with the open file, line and word under the cursor.
  const [pluginRun, setPluginRun] = useState<PluginRun>();
  const here = useRef({ path: '', line: 0 });
  async function runPluginCommand(plugin: CodePlugin, entry: { id: string; title: string }) {
    const editor = activeEditor();
    const word = editor && editor.state.wordAt(editor.state.selection.main.head);
    const symbol = word ? editor.state.sliceDoc(word.from, word.to) : undefined;
    const title = `${plugin.name}: ${entry.title}`;
    setPluginRun({ title, running: true, text: '' });
    setPanelView('output');
    try {
      const { result } = await withControl((sessionId) =>
        command('runPluginCommand', {
          sessionId,
          pluginId: plugin.pluginId,
          command: entry.id,
          context: {
            ...(here.current.path ? { file: here.current.path } : {}),
            ...(here.current.line ? { line: here.current.line } : {}),
            ...(symbol ? { symbol } : {}),
          },
        }),
      );
      const text =
        result.content
          ?.filter((item) => item.type === 'text')
          .map((item) => item.text)
          .join('\n') ||
        (result.structuredContent !== undefined
          ? JSON.stringify(result.structuredContent, null, 2)
          : 'The command returned nothing.');
      setPluginRun({ title, running: false, text, isError: result.isError === true });
    } catch (caught) {
      setPluginRun({ title, running: false, text: errorMessage(caught), isError: true });
    }
  }
  useEffect(() => {
    const removers = codePlugins.flatMap((plugin) =>
      plugin.commands.map((entry) =>
        registerCodeCommand({
          id: `plugin.${plugin.pluginId}.command.${entry.id}`,
          title: entry.title,
          category: plugin.name,
          run: () => void runPluginCommand(plugin, entry),
        }),
      ),
    );
    return () => removers.forEach((remove) => remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codePlugins]);
  // Each plugin view is also a palette command, "DeepThought: Open System".
  useEffect(() => {
    const removers = pluginViews.map((source) =>
      registerCodeCommand({
        id: `plugin.${source.pluginId}.view.${source.view}`,
        title: `Open ${source.title}`,
        category: source.name,
        run: () => togglePluginView(source),
      }),
    );
    return () => removers.forEach((remove) => remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginViews]);
  const [notice, setNotice] = useState<number>();
  const [saves, setSaves] = useState(0);
  // Quick Open's text while it is open: '' for files, '>' commands, ':' a line.
  const [quick, setQuick] = useState<string>();
  // Where to put the cursor in a file opened at a line, such as path:12 in Quick Open.
  const [reveal, setReveal] = useState<{ path: string; line: number; column?: number }>();

  // Opening Code provisions the person's worktree the first time, then takes its control lease.
  async function open() {
    const opened = (
      await command('openCode', { projectId, ...(folderId ? { runnerId: folderId } : {}) })
    ).result;
    setRecent(opened.folders);
    setWorkspace((current) =>
      current?.sessionId === opened.sessionId &&
      current.branch === opened.branch &&
      current.folder === opened.workspace &&
      current.trust === opened.trust
        ? current
        : {
            runnerId: opened.runnerId,
            sessionId: opened.sessionId,
            branch: opened.branch,
            folder: opened.workspace,
            trust: opened.trust,
          },
    );
    setAgentBranches(opened.agentBranches);
    setCodePlugins((current) =>
      JSON.stringify(current) === JSON.stringify(opened.plugins) ? current : opened.plugins,
    );
    return opened.sessionId;
  }
  // The repository's other worktrees are listed through your own workspace, on its runner.
  async function listWorktrees(sessionId: string) {
    setWorktrees((await command('listWorktrees', { sessionId })).result.worktrees);
  }
  // Reads go to an agent's worktree directly; yours and the repository's other worktrees go through your workspace.
  const target = (own: string) =>
    viewing?.sessionId
      ? { sessionId: viewing.sessionId }
      : viewing?.worktree
        ? { sessionId: own, worktree: viewing.worktree }
        : { sessionId: own };
  async function readVia<T>(run: (at: ReturnType<typeof target>) => Promise<T>) {
    if (viewing?.sessionId) return run(target(viewing.sessionId));
    return withControl((sessionId) => run(target(sessionId)));
  }
  useEffect(() => {
    if (!runtimeAvailable) return;
    let live = true;
    setError('');
    setTabs([]);
    setActive(undefined);
    setChanges([]);
    setSync(undefined);
    (async () => {
      const own = await open();
      void listWorktrees(own).catch(() => {});
      const listed = (await command('listFiles', target(own))).result;
      if (!live) return;
      setListings(new Map([['', listed.entries]]));
      setTruncated(listed.truncated);
      // Folders left open from the last branch load again; one this branch lacks stays empty.
      for (const folder of foldersRef.current)
        void command('listFiles', { ...target(own), path: folder })
          .then(({ result }) => live && storeListing(folder, result))
          .catch(() => {});
      if (viewing) return;
      const review = (await command('diff', { sessionId: own })).result;
      if (!live) return;
      setChanges(parseChanges(review.status));
      setSync(review.sync);
    })().catch((caught) => {
      if (!live) return;
      // A project with no folder yet starts at Open code, as VS Code's welcome page.
      if (/no runner with its repository/.test(errorMessage(caught))) setChoosing(true);
      else setError(errorMessage(caught));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, runtimeAvailable, viewing, folderId]);
  async function switchBranch(next?: Viewed) {
    if (next?.key === viewing?.key) return;
    if (
      tabs.some((tab) => tab.draft !== tab.text) &&
      !(await confirmAction('Switch branch without saving your changes?', {
        confirmLabel: 'Switch without saving',
      }))
    )
      return;
    setViewing(next);
  }
  // Keep control while the page is open; a lost lease is taken back on the next file opened.
  useEffect(() => {
    if (!workspace) return;
    const timer = setInterval(
      () => void command('heartbeat', { sessionId: workspace.sessionId }).catch(() => {}),
      30_000,
    );
    return () => clearInterval(timer);
  }, [workspace]);

  // Changes made in the terminal show up without asking, as VS Code's source control does.
  async function refreshChanges() {
    if (viewing) return;
    try {
      const review = (await withControl((sessionId) => command('diff', { sessionId }))).result;
      const next = parseChanges(review.status);
      setChanges(next);
      setSync(review.sync);
      // A file made in the terminal joins the tree; one deleted there leaves it.
      const stale = new Set(
        next.flatMap(
          (change) => staleFolder(listingsRef.current, change.path, change.letter === 'D') ?? [],
        ),
      );
      for (const folder of stale) await loadFolder(folder);
    } catch {
      // A failed check keeps the last list; the next one tries again.
    }
  }
  useEffect(() => {
    if (!workspace) return;
    const timer = setInterval(() => void refreshChanges(), 15_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, viewing]);
  // Another tab may have taken control of the workspace; opening Code again takes it back once.
  async function withControl<T>(run: (sessionId: string) => Promise<T>) {
    if (!workspace) throw new Error('This workspace isn’t open yet.');
    try {
      return await run(workspace.sessionId);
    } catch (caught) {
      if (!/Claim session control/.test(errorMessage(caught))) throw caught;
      return run(await open());
    }
  }
  async function openFile(path: string, line?: number, column?: number) {
    setActive(path);
    if (line) setReveal({ path, line, column });
    if (tabs.some((tab) => tab.path === path) || !workspace) return;
    setError('');
    try {
      const file = (await readVia((at) => command('readFile', { ...at, path }))).result;
      // A jump from the language server can ask for a file twice; it opens once.
      setTabs((list) =>
        list.some((value) => value.path === path) ? list : [...list, tabOf(path, file)],
      );
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  const tab = tabs.find((value) => value.path === active);
  here.current = { path: tab?.path ?? '', line: cursor?.line ?? 0 };
  // A rename's change to a file not in the editor: its tab gets the change, unsaved, opening
  // first when it isn't open.
  async function editElsewhere(path: string, change: (text: string) => string) {
    const open = tabsRef.current.find((value) => value.path === path);
    let base = open?.draft;
    let read: { text: string; hash: string; eol: LineEnding } | undefined;
    if (base === undefined) {
      try {
        const file = (await withControl((sessionId) => command('readFile', { sessionId, path })))
          .result;
        read = { hash: file.hash, ...fromDisk(file.text) };
        base = read.text;
      } catch (caught) {
        setError(errorMessage(caught));
        return undefined;
      }
    }
    const draft = change(base);
    setTabs((list) =>
      list.some((value) => value.path === path)
        ? list.map((value) =>
            value.path === path ? { ...value, draft: change(value.draft) } : value,
          )
        : [...list, { path, ...read!, draft }],
    );
    return draft;
  }
  // Another file of the open branch, read for extensions; a missing one is undefined.
  async function readOther(path: string) {
    if (!workspace) return undefined;
    try {
      return fromDisk((await readVia((at) => command('readFile', { ...at, path }))).result.text)
        .text;
    } catch {
      return undefined;
    }
  }
  const languageServers = useLanguageServers({
    sessionId: readOnly ? undefined : workspace?.sessionId,
    withControl,
    tabs: { open: (path) => showInTree(path), read: readOther, edit: editElsewhere },
    activePath: tab?.path,
    plugins: codePlugins,
  });
  const problemFiles = useMemo(
    () => Object.values(languageServers.problems),
    [languageServers.problems],
  );
  const counts = problemCounts(problemFiles);
  const [panelView, setPanelView] = useState<PanelView>('terminal');
  // Go to Symbol in Editor (⌘⇧O, or @ in Quick Open) lists the server's symbols of the open file.
  const symbolPath = useRef<string>(undefined);
  symbolPath.current = viewing ? undefined : tab?.path;
  useEffect(() => {
    setSymbolProvider(async (view) => {
      const path = symbolPath.current;
      if (!path) return [];
      const { doc } = view.state;
      return flatten(await languageServers.symbolsOf(path)).map((symbol) => ({
        name: symbol.name,
        kind: kindNames[symbol.kind],
        detail: symbol.container || kindNames[symbol.kind],
        from: Math.min(
          doc.line(Math.min(symbol.at.line + 1, doc.lines)).from + symbol.at.character,
          doc.length,
        ),
      }));
    });
    return () => setSymbolProvider(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [saving, setSaving] = useState(false);
  function edit(path: string, draft: string) {
    setTabs((list) => list.map((tab) => (tab.path === path ? { ...tab, draft } : tab)));
  }
  // Saving names the hash the file was read with, so someone else's change is never overwritten.
  async function save(path: string, text?: string) {
    const tab = tabs.find((value) => value.path === path);
    // The editor passes its own text, which may be ahead of the tab (a format just before saving).
    const content = text ?? tab?.draft;
    if (!tab || content === undefined || !workspace || saving || content === tab.text) return;
    setSaving(true);
    setError('');
    try {
      const { hash } = (
        await withControl((sessionId) =>
          command('writeFile', {
            sessionId,
            path,
            content: toDisk(content, tab.eol),
            baseHash: tab.hash,
          }),
        )
      ).result;
      setTabs((list) =>
        list.map((value) => (value.path === path ? { ...value, text: content, hash } : value)),
      );
      setSaves((value) => value + 1);
      void refreshChanges();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }
  // Files: Auto Save afterDelay saves the open file a second after typing stops.
  const activeTab = tabs.find((value) => value.path === active);
  useEffect(() => {
    if (settings.autoSave !== 'afterDelay' || viewing || !activeTab) return;
    if (activeTab.draft === activeTab.text) return;
    const timer = setTimeout(() => void save(activeTab.path), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.autoSave, activeTab?.draft, viewing]);
  // Commits what is saved, as VS Code does; unsaved edits stay in their tabs.
  async function commit(message: string) {
    setError('');
    try {
      const done = (await withControl((sessionId) => command('commitCode', { sessionId, message })))
        .result;
      setSync(done.sync);
      setChanges([]);
      void refreshChanges();
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    }
  }
  async function push() {
    setError('');
    try {
      setSync((await withControl((sessionId) => command('pushCode', { sessionId }))).result.sync);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  async function searchFiles(query: SearchQuery, glob?: string) {
    const { pattern, regex } = searchPattern(query);
    const input = { query: pattern, regex, caseSensitive: query.matchCase, glob };
    return (
      viewing
        ? await command('searchFiles', { sessionId: viewing.sessionId, ...input })
        : await withControl((sessionId) => command('searchFiles', { sessionId, ...input }))
    ).result;
  }
  // Replace All writes each file as read just now; a file with unsaved edits is left alone.
  async function replaceInFiles(query: SearchQuery, replacement: string, files: string[]) {
    if (viewing) return 'Agent branches are read-only.';
    let changed = 0;
    const skipped: string[] = [];
    const failed: string[] = [];
    for (const path of files) {
      const open = tabs.find((value) => value.path === path);
      if (open && open.draft !== open.text) {
        skipped.push(path);
        continue;
      }
      try {
        const file = (await withControl((sessionId) => command('readFile', { sessionId, path })))
          .result;
        const content = replaceAll(file.text, query, replacement);
        if (content === file.text) continue;
        const { hash } = (
          await withControl((sessionId) =>
            command('writeFile', { sessionId, path, content, baseHash: file.hash }),
          )
        ).result;
        changed++;
        setTabs((list) =>
          list.map((value) =>
            value.path === path
              ? { ...tabOf(path, { text: content, hash }), version: (value.version ?? 0) + 1 }
              : value,
          ),
        );
      } catch {
        failed.push(path);
      }
    }
    setSaves((value) => value + 1);
    void refreshChanges();
    return [
      `Replaced in ${changed} ${changed === 1 ? 'file' : 'files'}.`,
      skipped.length > 0 && `Save ${skipped.join(', ')} first to replace there.`,
      failed.length > 0 && `Couldn’t replace in ${failed.join(', ')}.`,
    ]
      .filter(Boolean)
      .join(' ');
  }
  async function closeTab(path: string) {
    const closing = tabs.find((tab) => tab.path === path);
    if (
      closing &&
      closing.draft !== closing.text &&
      !(await confirmAction(`Close ${path.split('/').at(-1)} without saving?`, {
        confirmLabel: 'Close without saving',
      }))
    )
      return;
    const index = tabs.findIndex((tab) => tab.path === path);
    const rest = tabs.filter((tab) => tab.path !== path);
    setTabs(rest);
    languageServers.closed(path);
    if (active === path) setActive(rest[Math.min(index, rest.length - 1)]?.path);
    if (split === path) setSplit(undefined);
  }
  const portsRef = useRef(ports);
  function noticePort({ port }: LocalAddress) {
    if (portsRef.current.includes(port)) return;
    portsRef.current = [...portsRef.current, port].sort((a, b) => a - b);
    setPorts(portsRef.current);
    setNotice(port);
  }
  function showPreview(address: LocalAddress) {
    setNotice(undefined);
    setAppPreview(address);
  }
  // The tab opens at once so the browser allows it, then goes to a fresh one-time address.
  function openInTab(address: LocalAddress) {
    setNotice(undefined);
    const opened = window.open('about:blank', '_blank');
    if (!opened) return setError('Your browser blocked the new tab. Allow pop-ups for Convoy.');
    opened.opener = null;
    withControl((sessionId) => command('openPreview', { sessionId, ...address }))
      .then(({ result }) => opened.location.replace(result.url))
      .catch((caught) => {
        opened.close();
        setError(errorMessage(caught));
      });
  }
  function storeListing(folder: string, listed: { entries: FolderEntry[]; truncated: boolean }) {
    setListings((current) => new Map(current).set(folder, listed.entries));
    if (listed.truncated) setTruncated(true);
  }
  async function loadFolder(folder: string) {
    const listed = (await readVia((at) => command('listFiles', { ...at, path: folder }))).result;
    storeListing(folder, listed);
  }

  // The explorer's new file, new folder, rename, move and delete; open tabs follow the file.
  async function changeFiles(change: FileChange) {
    setError('');
    const { operation } = change;
    if (operation === 'file')
      await withControl((sessionId) =>
        command('writeFile', { sessionId, path: change.path, content: '', baseHash: '' }),
      );
    else
      await withControl((sessionId) => command('changeFiles', { sessionId, ...change, operation }));
    if (change.operation === 'move') {
      const { path: from, to } = change;
      setTabs((list) => list.map((value) => ({ ...value, path: movedPath(value.path, from, to) })));
      setActive((current) => current && movedPath(current, from, to));
      setFolders((open) => new Set([...open].map((folder) => movedPath(folder, from, to))));
      forget(from);
    }
    if (change.operation === 'delete') {
      setTabs((list) => list.filter((value) => !within(value.path, change.path)));
      setActive((current) => (current && within(current, change.path) ? undefined : current));
      setFolders((open) => new Set([...open].filter((folder) => !within(folder, change.path))));
      forget(change.path);
    }
    void refreshChanges();
  }
  // A moved or deleted folder's listings go; the explorer lists it again where it now is.
  function forget(path: string) {
    setListings((current) => {
      const next = new Map(current);
      for (const folder of current.keys()) if (folder && within(folder, path)) next.delete(folder);
      return next;
    });
  }
  // VS Code's quick input keys work anywhere in Code, even while the editor has focus.
  useEffect(() => {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const onKey = (event: KeyboardEvent) => {
      const mod = mac ? event.metaKey : event.ctrlKey;
      const key = event.key.toLowerCase();
      let opened: string | undefined;
      if (mod && key === 'p' && !event.altKey) opened = event.shiftKey ? '>' : '';
      else if (mod && key === 'o' && event.shiftKey && !event.altKey) opened = '@';
      else if (event.key === 'F1') opened = '>';
      else if (mod && event.key === '\\') {
        event.preventDefault();
        return splitRef.current();
      } else if (mod && key === ',') {
        event.preventDefault();
        return openSettings();
      } else if (event.altKey && !mod && event.code === 'KeyZ') {
        event.preventDefault();
        return changeSettings((current) => ({ ...current, wordWrap: !current.wordWrap }));
      } else if (mod && event.shiftKey && (key === 'f' || key === 'h')) {
        event.preventDefault();
        event.stopPropagation();
        return showSearch(key === 'h');
      } else if (event.ctrlKey && !event.metaKey && key === 'g' && !event.shiftKey) opened = ':';
      if (opened === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      setQuick(opened);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const splitRef = useRef(() => {});
  splitRef.current = () => {
    if (tab) setSplit(tab.path);
  };
  const openChangesRef = useRef(() => {});
  openChangesRef.current = () => {
    if (tab) void openChanges(tab.path);
  };
  const saveActive = useRef(() => {});
  saveActive.current = () => {
    if (tab) void save(tab.path, activeEditor()?.state.doc.toString());
  };
  useEffect(() => {
    const removers = [
      registerEditorCommands(),
      registerLanguageCommands(),
      registerCodeCommand({
        id: 'workbench.quickOpen',
        title: 'Go to File...',
        keys: keyLabel('Mod-p'),
        run: () => setQuick(''),
      }),
      registerCodeCommand({
        id: 'workbench.gotoSymbol',
        title: 'Go to Symbol in Editor...',
        keys: keyLabel('Mod-Shift-o'),
        run: () => setQuick('@'),
      }),
      registerCodeCommand({
        id: 'workbench.gotoLine',
        title: 'Go to Line/Column...',
        keys: keyLabel('Ctrl-g'),
        run: () => setQuick(':'),
      }),
      registerCodeCommand({
        id: 'workbench.save',
        title: 'Save',
        category: 'File',
        keys: keyLabel('Mod-s'),
        run: () => saveActive.current(),
      }),
      registerCodeCommand({
        id: 'workbench.explorer',
        title: 'Show Explorer',
        category: 'View',
        run: () => setSidebar('files'),
      }),
      registerCodeCommand({
        id: 'workbench.findInFiles',
        title: 'Find in Files',
        category: 'Search',
        keys: keyLabel('Mod-Shift-f'),
        run: () => showSearch(false),
      }),
      registerCodeCommand({
        id: 'workbench.replaceInFiles',
        title: 'Replace in Files',
        category: 'Search',
        keys: keyLabel('Mod-Shift-h'),
        run: () => showSearch(true),
      }),
      registerCodeCommand({
        id: 'workbench.extensions',
        title: 'Show Extensions',
        category: 'View',
        run: () => setSidebar('extensions'),
      }),
      registerCodeCommand({
        id: 'workbench.settings',
        title: 'Open Settings',
        category: 'Preferences',
        keys: keyLabel('Mod-,'),
        run: openSettings,
      }),
      registerCodeCommand({
        id: 'workbench.wordWrap',
        title: 'Toggle Word Wrap',
        category: 'View',
        keys: keyLabel('Alt-z'),
        run: () => changeSettings((current) => ({ ...current, wordWrap: !current.wordWrap })),
      }),
      registerCodeCommand({
        id: 'workbench.splitEditor',
        title: 'Split Editor',
        category: 'View',
        keys: keyLabel('Mod-\\'),
        run: () => splitRef.current(),
      }),
      registerCodeCommand({
        id: 'git.openChange',
        title: 'Open Changes',
        category: 'Git',
        run: () => openChangesRef.current(),
      }),
      registerCodeCommand({
        id: 'workbench.systemView',
        title: 'Toggle System View',
        category: 'View',
        run: () => {
          setPluginView(undefined);
          setSystemView((shown) => !shown);
        },
      }),
      registerCodeCommand({
        id: 'workbench.colorTheme',
        title: 'Color Theme',
        category: 'Preferences',
        run: () => setPicking(true),
      }),
    ];
    return () => removers.forEach((remove) => remove());
  }, []);

  const tree = useMemo(() => fileTree(listings), [listings]);
  const splitTab = tabs.find((value) => value.path === split);
  // The status bar's indentation and language for the open file, as VS Code names them.
  const indentation = useMemo(() => {
    const detected = settings.detectIndentation && tab ? detectIndentation(tab.text) : undefined;
    const spaces = detected?.insertSpaces ?? settings.insertSpaces;
    return spaces
      ? `Spaces: ${detected?.tabSize ?? settings.tabSize}`
      : `Tab Size: ${settings.tabSize}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, tab?.path, tab?.text]);
  const language = tab
    ? (LanguageDescription.matchFilename(languages, tab.path)?.name ?? 'Plain Text')
    : '';
  const letters = useMemo(() => treeLetters(changes), [changes]);
  const showInTree = (path: string, line?: number) => {
    setFolders((open) => new Set([...open, ...parentFolders(path)]));
    for (const folder of parentFolders(path))
      if (!listingsRef.current.has(folder)) void loadFolder(folder).catch(() => {});
    void openFile(path, line);
  };
  const extension =
    active === `extension:${extensionTab}`
      ? catalog.find((value) => value.id === extensionTab)
      : undefined;
  const extensionTabFor = catalog.find((value) => value.id === extensionTab);
  const picker =
    slot &&
    workspace &&
    createPortal(
      <FolderPicker
        current={{ runnerId: workspace.runnerId, path: workspace.folder }}
        computer={computer}
        folders={recent}
        open={openFolder}
        openOther={() => setChoosing(true)}
        agents={agentBranches}
        viewing={viewing}
        view={(next) => void switchBranch(next)}
        refresh={() => void open().catch(() => {})}
      />,
      slot,
    );
  if (choosing && state)
    return (
      <div className="code-page">
        <OpenCode
          state={state}
          projectId={projectId}
          recent={recent}
          computer={computer}
          open={openFolder}
          cancel={workspace ? () => setChoosing(false) : undefined}
        />
      </div>
    );
  return (
    <div className="code-page">
      {picker}
      <div className="code-work">
        <div className="code-activity" role="tablist" aria-label="Views">
          <button
            role="tab"
            aria-selected={sidebar === 'files'}
            aria-label="Explorer"
            title="Explorer"
            onClick={() => setSidebar('files')}
          >
            <Files size={20} />
          </button>
          <button
            role="tab"
            aria-selected={sidebar === 'search'}
            aria-label="Search"
            title={`Search (${keyLabel('Mod-Shift-f')})`}
            onClick={() => showSearch(false)}
          >
            <Search size={20} />
          </button>
          <button
            role="tab"
            aria-selected={sidebar === 'extensions'}
            aria-label="Extensions"
            title="Extensions"
            onClick={() => setSidebar('extensions')}
          >
            <Blocks size={20} />
          </button>
          {!viewing && pluginViews.length > 0 && (
            <div className="code-activity-plugins">
              {pluginViews.map((source) => {
                const shown =
                  pluginView?.pluginId === source.pluginId && pluginView.view === source.view;
                return (
                  <button
                    key={`${source.pluginId}:${source.view}`}
                    aria-pressed={shown}
                    aria-label={source.label}
                    title={source.label}
                    onClick={() => togglePluginView(source)}
                  >
                    <Network size={20} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <nav
          className={sidebar === 'files' ? 'code-explorer' : `code-explorer is-${sidebar}`}
          aria-label={
            sidebar === 'files' ? 'Explorer' : sidebar === 'search' ? 'Search' : 'Extensions'
          }
        >
          {sidebar === 'search' ? (
            <SearchView
              focus={searchFocus}
              search={searchFiles}
              open={(path, line, column) => {
                setFolders((open) => new Set([...open, ...parentFolders(path)]));
                void openFile(path, line, column);
              }}
              replace={replaceInFiles}
            />
          ) : sidebar === 'extensions' ? (
            <ExtensionsView
              installed={installed}
              plugins={codePlugins}
              selected={extensionTab}
              select={showExtension}
              actions={extensionActions}
            />
          ) : (
            <>
              <Explorer
                tree={tree}
                listings={listings}
                open={folders}
                setOpen={setFolders}
                loadFolder={loadFolder}
                active={active}
                reveal={showInTree}
                letters={letters}
                icons={icons}
                readOnly={readOnly}
                change={changeFiles}
                setError={setError}
              />
              {truncated && (
                <p className="code-note">Large folders show their first 10,000 entries.</p>
              )}
              {!viewing && (
                <Outline
                  path={tab?.path}
                  version={`${languageServers.servers.map(({ key }) => languageServers.states[key]?.status).join(' ')}
${tab?.draft ?? ''}`}
                  symbolsOf={languageServers.symbolsOf}
                  reveal={(path, symbol) => void languageServers.reveal(path, symbol.at)}
                />
              )}
              {!readOnly && (
                <SourceControl
                  changes={changes}
                  sync={sync}
                  active={active}
                  reveal={(path) => void openChanges(path)}
                  commit={commit}
                  push={push}
                  icons={icons}
                />
              )}
            </>
          )}
        </nav>
        <section className="code-editor-area" aria-label="Editor">
          <div className="code-editor-split">
            <div className="code-editor-group">
              {(tabs.length > 0 || extensionTabFor || settingsOpen || diffTab) && (
                <div className="code-tabs" role="tablist">
                  {tabs.map((value) => (
                    <div
                      key={value.path}
                      className="code-tab"
                      role="tab"
                      aria-selected={value.path === active}
                    >
                      <button title={value.path} onClick={() => setActive(value.path)}>
                        <FileIcon icons={icons} name={value.path.split('/').at(-1)!} />
                        {value.path.split('/').at(-1)}
                      </button>
                      <button
                        className="code-tab-close"
                        aria-label={
                          value.draft === value.text
                            ? `Close ${value.path}`
                            : `Close ${value.path}, not saved`
                        }
                        onClick={() => void closeTab(value.path)}
                      >
                        {value.draft === value.text ? (
                          <X size={13} />
                        ) : (
                          <span className="code-tab-unsaved" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  ))}
                  {diffTab && (
                    <div
                      className="code-tab is-extension"
                      role="tab"
                      aria-selected={active === 'diff:'}
                    >
                      <button title={diffTab.path} onClick={() => setActive('diff:')}>
                        {diffTab.path.split('/').at(-1)} (Working Tree)
                      </button>
                      <button
                        className="code-tab-close"
                        aria-label={`Close ${diffTab.path} (Working Tree)`}
                        onClick={closeDiff}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}
                  {settingsOpen && (
                    <div className="code-tab" role="tab" aria-selected={active === 'settings:'}>
                      <button onClick={openSettings}>Settings</button>
                      <button
                        className="code-tab-close"
                        aria-label="Close Settings"
                        onClick={closeSettings}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}
                  {extensionTabFor && (
                    <div
                      className="code-tab is-extension"
                      role="tab"
                      aria-selected={extension === extensionTabFor}
                    >
                      <button onClick={() => showExtension(extensionTabFor.id)}>
                        Extension: {extensionTabFor.name}
                      </button>
                      <button
                        className="code-tab-close"
                        aria-label={`Close Extension: ${extensionTabFor.name}`}
                        onClick={closeExtension}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}
                </div>
              )}
              {error && (
                <p className="code-error" role="alert">
                  {error}
                </p>
              )}
              {tab ? (
                <>
                  <Breadcrumbs path={tab.path} tree={tree} open={showInTree} />
                  <CodeEditor
                    key={`${tab.path}:${tab.version ?? 0}`}
                    path={tab.path}
                    text={tab.draft}
                    onChange={(draft) => edit(tab.path, draft)}
                    onSave={(text) => void save(tab.path, text)}
                    readOnly={readOnly}
                    extensions={loaded}
                    colorTheme={colorTheme}
                    readFile={readOther}
                    reveal={reveal?.path === tab.path ? reveal : undefined}
                    languageServer={readOnly ? undefined : languageServers.extensionFor(tab.path)}
                    settings={settings}
                    onCursor={setCursor}
                  />
                </>
              ) : active === 'diff:' && diffTab ? (
                <DiffView
                  key={diffTab.path}
                  {...diffTab}
                  colorTheme={colorTheme}
                  openFile={() => showInTree(diffTab.path)}
                />
              ) : active === 'settings:' ? (
                <SettingsPage settings={settings} change={(next) => changeSettings(() => next)} />
              ) : extension ? (
                <ExtensionPage
                  extension={extension}
                  installed={installed}
                  actions={extensionActions}
                />
              ) : (
                !error && (
                  <p className="code-empty">
                    {workspace ? 'Open a file from the tree.' : 'Opening the repository…'}
                  </p>
                )
              )}
            </div>
            {splitTab && (
              <div className="code-editor-group code-split" aria-label="Second editor group">
                <div className="code-tabs" role="tablist">
                  <div className="code-tab" role="tab" aria-selected="true">
                    <button title={splitTab.path}>{splitTab.path.split('/').at(-1)}</button>
                    <button
                      className="code-tab-close"
                      aria-label={`Close ${splitTab.path} in the second group`}
                      onClick={() => setSplit(undefined)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
                <CodeEditor
                  key={`${splitTab.path}:${splitTab.version ?? 0}`}
                  path={splitTab.path}
                  text={splitTab.draft}
                  onChange={(draft) => edit(splitTab.path, draft)}
                  onSave={(text) => void save(splitTab.path, text)}
                  readOnly={readOnly}
                  extensions={loaded}
                  colorTheme={colorTheme}
                  readFile={readOther}
                  settings={settings}
                />
              </div>
            )}
            {appPreview && !viewing && (
              <PreviewPane
                address={appPreview}
                reloads={saves}
                withControl={withControl}
                open={showPreview}
                openInTab={openInTab}
                close={() => setAppPreview(undefined)}
              />
            )}
            {pluginView && !viewing && (
              <SystemPane
                source={pluginView}
                workspace={workspace?.folder}
                at={tab && cursor ? { path: tab.path, line: cursor.line } : undefined}
                withControl={withControl}
                openFile={showInTree}
                close={() => setPluginView(undefined)}
              />
            )}
            {systemView && !viewing && (
              <SystemPane
                workspace={workspace?.folder}
                at={tab && cursor ? { path: tab.path, line: cursor.line } : undefined}
                withControl={withControl}
                openFile={showInTree}
                close={() => setSystemView(false)}
              />
            )}
          </div>
          {notice !== undefined && !viewing && (
            <div className="code-notice" role="status">
              <p>
                <Globe size={15} />
                Your app on port {notice} is running.
                <button aria-label="Dismiss" onClick={() => setNotice(undefined)}>
                  <X size={14} />
                </button>
              </p>
              <div className="code-notice-actions">
                <button onClick={() => openInTab({ port: notice, path: '/' })}>
                  Open in new tab
                </button>
                <button
                  className="is-primary"
                  onClick={() => showPreview({ port: notice, path: '/' })}
                >
                  Preview
                </button>
              </div>
            </div>
          )}
          {workspace && !browsing && (
            <TerminalPanel
              sessionId={workspace.sessionId}
              withControl={withControl}
              ports={ports}
              onAddress={noticePort}
              preview={showPreview}
              openInTab={openInTab}
              view={panelView}
              setView={setPanelView}
              output={pluginRun && <PluginOutput run={pluginRun} openFile={showInTree} />}
              problems={{
                count: counts.errors + counts.warnings,
                content: (
                  <ProblemsView
                    files={problemFiles}
                    reveal={(file, item) =>
                      void languageServers.reveal(file.path, item.range.start)
                    }
                  />
                ),
              }}
            />
          )}
        </section>
      </div>
      {quick !== undefined && (
        <QuickInput
          initial={quick}
          findFiles={async (query) =>
            (await readVia((at) => command('findFiles', { ...at, query }))).result.paths
          }
          recent={[...tabs].reverse().map((value) => value.path)}
          open={(path, line) => showInTree(path, line)}
          close={() => setQuick(undefined)}
        />
      )}
      {picking && (
        <ThemePicker
          themes={themes}
          current={themeId}
          preview={(id) => setPreview(id ?? null)}
          pick={(id) => closePicker(id, true)}
          cancel={() => closePicker(undefined, false)}
        />
      )}
      {workspace && browsing && asking && (
        <TrustDialog
          folder={workspace.folder}
          computer={computer(workspace.runnerId)}
          trust={() => void trustFolder().catch((caught) => setError(errorMessage(caught)))}
          browse={() => setAsking(false)}
        />
      )}
      <footer className="code-status">
        {workspace?.trust === 'contained' && (
          <span title="This runner only runs code in a sandbox, so the terminal has no network. Give it full computer access in Settings › Environments to run Code as you.">
            Sandboxed
          </span>
        )}
        {browsing && (
          <button
            className="code-browse-only"
            title="Trust this folder to edit it and use the terminal"
            onClick={() => setAsking(true)}
          >
            Browse only
          </button>
        )}
        {workspace && (
          <BranchMenu
            branch={workspace.branch}
            // Your own checkout is the one open, not another worktree.
            worktrees={worktrees.filter((worktree) => worktree.path !== workspace.folder)}
            viewing={viewing}
            view={(next) => void switchBranch(next)}
            onOpen={() =>
              void open()
                .then(listWorktrees)
                .catch(() => {})
            }
          />
        )}
        {!viewing && sync?.upstream && sync.ahead + sync.behind > 0 && (
          <button
            className="code-sync"
            title={`${sync.ahead} to push and ${sync.behind} to pull from ${sync.upstream}. Push now.`}
            onClick={() => void push()}
          >
            {sync.behind}↓ {sync.ahead}↑
          </button>
        )}
        {!viewing && (
          <button
            className="code-problem-counts"
            title={`${counts.errors} errors and ${counts.warnings} warnings. Show Problems.`}
            onClick={() => setPanelView('problems')}
          >
            <CircleX size={13} /> {counts.errors}
            <TriangleAlert size={13} /> {counts.warnings}
          </button>
        )}
        {tab && cursor && (
          <div className="code-status-editor">
            <button title="Go to Line/Column" onClick={() => setQuick(':')}>
              Ln {cursor.line}, Col {cursor.column}
              {cursor.selected > 0 && ` (${cursor.selected} selected)`}
              {cursor.cursors > 1 && ` (${cursor.cursors} selections)`}
            </button>
            <button title="Select Indentation" onClick={openSettings}>
              {indentation}
            </button>
            <span title="End of Line Sequence">{tab.eol}</span>
            <span>{language}</span>
          </div>
        )}
        {languageServers.servers.map(({ key, name }) => {
          const serverState = languageServers.states[key];
          if (!serverState) return null;
          return (
            <button
              key={key}
              className="code-language"
              title={
                serverState.status === 'ready'
                  ? `${name} language server is running`
                  : 'message' in serverState
                    ? `${serverState.message} Click to start it again.`
                    : `Starting the ${name} language server`
              }
              disabled={serverState.status === 'starting' || serverState.status === 'ready'}
              onClick={() => languageServers.restart(key)}
            >
              {'{ }'} {name}
              {serverState.status === 'starting' && ' …'}
              {(serverState.status === 'stopped' || serverState.status === 'unavailable') && ' ⚠'}
            </button>
          );
        })}
      </footer>
    </div>
  );
}
