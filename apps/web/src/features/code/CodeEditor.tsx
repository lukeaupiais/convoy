import { useEffect, useRef } from 'react';
import {
  Compartment,
  EditorState,
  Prec,
  type Extension as EditorExtension,
} from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { editorPath, editorReadFile, editorSave } from './extensions';
import { activeEditor, setActiveEditor } from './commands';
import { goTo } from './go-to';
import { settingsExtensions, type CodeSettings } from './settings';
import { vscodeSetup } from './vscode-setup';
import { convoyTheme, layout } from './editor-theme';

export type Cursor = { line: number; column: number; selected: number; cursors: number };

const cursorOf = (state: EditorState): Cursor => {
  const { main, ranges } = state.selection;
  const line = state.doc.lineAt(main.head);
  return {
    line: line.number,
    column: main.head - line.from + 1,
    selected: ranges.reduce((total, range) => total + range.to - range.from, 0),
    cursors: ranges.length,
  };
};

/**
 * CodeMirror with the file's language loaded from its name. The editor owns the text while it
 * is open: it starts from `text` and reports each change; ⌘S or Ctrl+S asks to save.
 */
export function CodeEditor({
  path,
  text,
  onChange,
  onSave,
  readOnly = false,
  extensions = [],
  colorTheme,
  readFile,
  reveal,
  languageServer,
  settings,
  onCursor,
}: {
  path: string;
  text: string;
  onChange: (text: string) => void;
  /** Asks to save, with the text as the editor has it now. */
  onSave: (text: string) => void;
  readOnly?: boolean;
  /** Installed extensions, which apply to open editors as soon as they change. */
  extensions?: EditorExtension[];
  /** A picked colour theme; without one the editor uses Convoy's colours. */
  colorTheme?: EditorExtension;
  /** Reads another file of the repository, for extensions such as Prettier. */
  readFile?: (path: string) => Promise<string | undefined>;
  /** A line (and column) to show; a new object moves there again. */
  reveal?: { line: number; column?: number };
  /** The file's connection to its language server, once that server is running. */
  languageServer?: EditorExtension;
  /** Code's editor settings; other editors, such as Data's, keep CodeMirror's own. */
  settings?: CodeSettings;
  /** The main cursor's line and column, and how much is selected, for the status bar. */
  onCursor?: (cursor: Cursor) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onChange, onSave, readFile, onCursor });
  handlers.current = { onChange, onSave, readFile, onCursor };
  const added = useRef<{
    view: EditorView;
    compartment: Compartment;
    colors: Compartment;
    server: Compartment;
    configured: Compartment;
  }>(undefined);
  useEffect(() => {
    const language = new Compartment();
    const compartment = new Compartment();
    const colors = new Compartment();
    const server = new Compartment();
    const configured = new Compartment();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          compartment.of(extensions),
          vscodeSetup,
          layout,
          colors.of(colorTheme ?? convoyTheme),
          configured.of(settings ? settingsExtensions(settings, text) : []),
          Prec.highest(
            keymap.of([
              {
                key: 'Mod-s',
                run: (view) => {
                  handlers.current.onSave(view.state.doc.toString());
                  return true;
                },
              },
            ]),
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlers.current.onChange(update.state.doc.toString());
            if (update.focusChanged && update.view.hasFocus) setActiveEditor(update.view);
            if (update.selectionSet || update.docChanged)
              handlers.current.onCursor?.(cursorOf(update.state));
          }),
          language.of([]),
          server.of(languageServer ?? []),
          EditorState.readOnly.of(readOnly),
        ],
      }),
    });
    editorSave.set(view, () => handlers.current.onSave(view.state.doc.toString()));
    editorPath.set(view, path);
    editorReadFile.set(
      view,
      (other) => handlers.current.readFile?.(other) ?? Promise.resolve(undefined),
    );
    added.current = { view, compartment, colors, server, configured };
    handlers.current.onCursor?.(cursorOf(view.state));
    setActiveEditor(view);
    let live = true;
    void LanguageDescription.matchFilename(languages, path)
      ?.load()
      .then((support) => {
        if (live) view.dispatch({ effects: language.reconfigure(support) });
      })
      .catch(() => {});
    return () => {
      live = false;
      if (activeEditor() === view) setActiveEditor(undefined);
      view.destroy();
    };
    // `text` is only where editing starts; the open editor keeps its own document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  useEffect(() => {
    const current = added.current;
    current?.view.dispatch({ effects: current.compartment.reconfigure(extensions) });
  }, [extensions]);
  useEffect(() => {
    const current = added.current;
    current?.view.dispatch({ effects: current.colors.reconfigure(colorTheme ?? convoyTheme) });
  }, [colorTheme]);
  useEffect(() => {
    const current = added.current;
    if (!current || !settings) return;
    const extension = settingsExtensions(settings, current.view.state.doc.toString());
    current.view.dispatch({ effects: current.configured.reconfigure(extension) });
  }, [settings]);
  // The same file open in a split editor changes this one's text; the editor being typed in
  // already has it.
  useEffect(() => {
    const view = added.current?.view;
    if (!view || view.hasFocus || view.state.doc.toString() === text) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  }, [text]);
  useEffect(() => {
    const current = added.current;
    if (current && reveal) goTo(current.view, reveal.line, reveal.column);
  }, [reveal]);
  useEffect(() => {
    const current = added.current;
    current?.view.dispatch({ effects: current.server.reconfigure(languageServer ?? []) });
  }, [languageServer]);
  return <div className="code-editor" ref={host} />;
}
