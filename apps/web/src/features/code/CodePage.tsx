import { GitBranch, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { command } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { CodeEditor } from './CodeEditor';
import { FileTree } from './FileTree';
import { TerminalPanel } from './TerminalPanel';
import { fileTree, parentFolders } from './file-tree';
import './code.css';

/** An open file: what was last read or saved, and the text being edited. */
type Tab = { path: string; text: string; hash: string; draft: string };

/** The project's repository as VS Code shows it: a file tree, editor tabs and a status bar. */
export function CodePage({
  projectId,
  runtimeAvailable,
}: {
  projectId: string;
  runtimeAvailable: boolean;
}) {
  const [workspace, setWorkspace] = useState<{ sessionId: string; branch: string }>();
  const [paths, setPaths] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [folders, setFolders] = useState(new Set<string>());
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string>();
  const [error, setError] = useState('');

  // Opening Code provisions the person's worktree the first time, then takes its control lease.
  async function open() {
    const opened = (await command('openCode', { projectId })).result;
    setWorkspace(opened);
    return opened.sessionId;
  }
  useEffect(() => {
    if (!runtimeAvailable) return;
    let live = true;
    setError('');
    (async () => {
      const sessionId = await open();
      const listed = (await command('listFiles', { sessionId })).result;
      if (!live) return;
      setPaths(listed.paths);
      setTruncated(listed.truncated);
    })().catch((caught) => live && setError(errorMessage(caught)));
    return () => {
      live = false;
    };
  }, [projectId, runtimeAvailable]);
  // Keep control while the page is open; a lost lease is taken back on the next file opened.
  useEffect(() => {
    if (!workspace) return;
    const timer = setInterval(
      () => void command('heartbeat', { sessionId: workspace.sessionId }).catch(() => {}),
      30_000,
    );
    return () => clearInterval(timer);
  }, [workspace]);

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
  async function openFile(path: string) {
    setActive(path);
    if (tabs.some((tab) => tab.path === path) || !workspace) return;
    setError('');
    try {
      const file = (await withControl((sessionId) => command('readFile', { sessionId, path })))
        .result;
      setTabs((list) => [...list, { path, ...file, draft: file.text }]);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  const [saving, setSaving] = useState(false);
  function edit(path: string, draft: string) {
    setTabs((list) => list.map((tab) => (tab.path === path ? { ...tab, draft } : tab)));
  }
  // Saving names the hash the file was read with, so someone else's change is never overwritten.
  async function save(path: string) {
    const tab = tabs.find((value) => value.path === path);
    if (!tab || !workspace || saving || tab.draft === tab.text) return;
    setSaving(true);
    setError('');
    const content = tab.draft;
    try {
      const { hash } = (
        await withControl((sessionId) =>
          command('writeFile', { sessionId, path, content, baseHash: tab.hash }),
        )
      ).result;
      setTabs((list) =>
        list.map((value) => (value.path === path ? { ...value, text: content, hash } : value)),
      );
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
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
    if (active === path) setActive(rest[Math.min(index, rest.length - 1)]?.path);
  }
  function toggle(path: string) {
    setFolders((open) => {
      const next = new Set(open);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  const tree = useMemo(() => fileTree(paths), [paths]);
  const tab = tabs.find((value) => value.path === active);
  return (
    <div className="code-page">
      <div className="code-work">
        <nav className="code-explorer" aria-label="Explorer">
          <FileTree
            nodes={tree}
            open={folders}
            toggle={toggle}
            selected={active}
            select={(path) => {
              setFolders((open) => new Set([...open, ...parentFolders(path)]));
              void openFile(path);
            }}
          />
          {truncated && <p className="code-note">Showing the first {paths.length} files.</p>}
        </nav>
        <section className="code-editor-area" aria-label="Editor">
          {tabs.length > 0 && (
            <div className="code-tabs" role="tablist">
              {tabs.map((value) => (
                <div
                  key={value.path}
                  className="code-tab"
                  role="tab"
                  aria-selected={value.path === active}
                >
                  <button title={value.path} onClick={() => setActive(value.path)}>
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
            </div>
          )}
          {error && (
            <p className="code-error" role="alert">
              {error}
            </p>
          )}
          {tab ? (
            <>
              <div className="code-crumbs">{tab.path.split('/').join(' › ')}</div>
              <CodeEditor
                key={tab.path}
                path={tab.path}
                text={tab.draft}
                onChange={(draft) => edit(tab.path, draft)}
                onSave={() => void save(tab.path)}
              />
            </>
          ) : (
            !error && (
              <p className="code-empty">
                {workspace ? 'Open a file from the tree.' : 'Opening the repository…'}
              </p>
            )
          )}
          {workspace && <TerminalPanel sessionId={workspace.sessionId} withControl={withControl} />}
        </section>
      </div>
      <footer className="code-status">
        {workspace && (
          <span>
            <GitBranch size={12} aria-hidden="true" />
            {workspace.branch}
          </span>
        )}
      </footer>
    </div>
  );
}
