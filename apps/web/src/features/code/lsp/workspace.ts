import { LSPPlugin, Workspace, type LSPClient, type WorkspaceFile } from '@codemirror/lsp-client';
import { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { pathOf } from './languages';

/** What the workspace needs from Code's tabs. */
export type Tabs = {
  /** Opens a file in a tab, or shows its tab, as clicking it in the tree does. */
  open: (path: string) => void;
  /** Reads a file of the workspace; undefined when it can't be read. */
  read: (path: string) => Promise<string | undefined>;
};

class OpenFile implements WorkspaceFile {
  constructor(
    public uri: string,
    public languageId: string,
    public version: number,
    public doc: Text,
    public view: EditorView | null,
  ) {}
  getView() {
    return this.view;
  }
}

/**
 * The files a language server sees: the one in the editor, as LSP's open document, and others
 * read on demand for references. Going to another file opens it in a tab, as VS Code does.
 */
export class CodeWorkspace extends Workspace {
  files: OpenFile[] = [];
  private versions = new Map<string, number>();
  private waiting = new Map<string, () => void>();
  private read = new Map<string, Promise<OpenFile | null>>();
  /** Files read for a request, by URI, as they were read. */
  readDocs = new Map<string, Text>();

  constructor(
    client: LSPClient,
    private rootUri: string,
    private tabs: Tabs,
  ) {
    super(client);
  }
  private nextVersion(uri: string) {
    const version = (this.versions.get(uri) ?? -1) + 1;
    this.versions.set(uri, version);
    return version;
  }
  syncFiles() {
    const updates = [];
    for (const file of this.files) {
      const plugin = file.view && LSPPlugin.get(file.view);
      if (!plugin || plugin.unsyncedChanges.empty) continue;
      updates.push({ changes: plugin.unsyncedChanges, file, prevDoc: file.doc });
      file.doc = file.view!.state.doc;
      file.version = this.nextVersion(file.uri);
      plugin.clear();
    }
    return updates;
  }
  openFile(uri: string, languageId: string, view: EditorView) {
    this.closeFile(uri);
    const file = new OpenFile(uri, languageId, this.nextVersion(uri), view.state.doc, view);
    this.files.push(file);
    this.read.delete(uri);
    this.client.didOpen(file);
    this.waiting.get(uri)?.();
    this.waiting.delete(uri);
  }
  closeFile(uri: string, view?: EditorView) {
    const file = this.getFile(uri);
    // An editor closing after another took over the file leaves that one open.
    if (!file || (view && file.getView() !== view)) return;
    this.files = this.files.filter((file) => file.uri !== uri);
    this.client.didClose(uri);
  }
  /** A file the editor doesn't have open is read from the workspace, as it is on disk. */
  requestFile(uri: string): Promise<WorkspaceFile | null> {
    const open = this.getFile(uri);
    if (open) return Promise.resolve(open);
    const path = pathOf(this.rootUri, uri);
    if (!path) return Promise.resolve(null);
    let file = this.read.get(uri);
    if (!file) {
      file = this.tabs.read(path).then((text) => {
        if (text === undefined) return null;
        const doc = Text.of(text.split('\n'));
        this.readDocs.set(uri, doc);
        return new OpenFile(uri, '', 0, doc, null);
      });
      this.read.set(uri, file);
    }
    return file;
  }
  displayFile(uri: string): Promise<EditorView | null> {
    const path = pathOf(this.rootUri, uri);
    if (!path) return Promise.resolve(null);
    // The editor the file ends up in gets the focus, as after a jump in VS Code. React may
    // replace the first editor it makes, so the one open a moment later is the one used.
    const settled = () =>
      new Promise<EditorView | null>((resolve) =>
        setTimeout(() => {
          const view = this.getFile(uri)?.getView() ?? null;
          view?.focus();
          resolve(view);
        }),
      );
    const open = this.getFile(uri)?.getView();
    this.tabs.open(path);
    if (open) return settled();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(uri);
        resolve(null);
      }, 15_000);
      this.waiting.set(uri, () => {
        clearTimeout(timer);
        void settled().then(resolve);
      });
    });
  }
}

/**
 * CodeMirror's client maps positions only in files that were open when a request started, so
 * references in files read for that request fail. They are mapped from the text as read.
 */
export function mapReadFiles(client: LSPClient) {
  const create = client.workspaceMapping.bind(client);
  client.workspaceMapping = () => {
    const mapping = create();
    const starts = (mapping as unknown as { startDocs: Map<string, Text> }).startDocs;
    const map = mapping.mapPosition.bind(mapping) as (...args: unknown[]) => number;
    mapping.mapPosition = ((uri: string, ...rest: unknown[]) => {
      const read = (client.workspace as CodeWorkspace).readDocs.get(uri);
      if (!starts.has(uri) && read) starts.set(uri, read);
      return map(uri, ...rest);
    }) as typeof mapping.mapPosition;
    return mapping;
  };
  return client;
}
