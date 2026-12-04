import { useEffect, useRef } from 'react';
import {
  Compartment,
  EditorState,
  Prec,
  type Extension as EditorExtension,
} from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { tags } from '@lezer/highlight';
import { editorPath, editorReadFile, editorSave } from './extensions';
import { activeEditor, setActiveEditor } from './commands';
import { goTo } from './go-to';
import { settingsExtensions, type CodeSettings } from './settings';
import { vscodeSetup } from './vscode-setup';

// Size and type stay Convoy's whatever colour theme is picked.
const layout = EditorView.theme({
  '&': { height: '100%' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    fontSize: 'var(--text-md)',
    lineHeight: '1.6',
  },
});

const convoyColors = EditorView.theme(
  {
    '&': { color: 'var(--color-text)', backgroundColor: 'var(--color-surface)' },
    '.cm-gutters': {
      backgroundColor: 'var(--color-surface)',
      color: 'var(--color-text-subtle)',
      border: 'none',
    },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--color-surface-raised)' },
    '.cm-cursor': { borderLeftColor: 'var(--color-accent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: 'var(--color-surface-selected)',
    },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--color-teal)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--color-accent)' },
  { tag: [tags.comment], color: 'var(--color-text-subtle)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--color-warning)' },
  { tag: [tags.typeName, tags.className, tags.tagName], color: 'var(--color-info)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--color-text-muted)' },
  { tag: [tags.invalid], color: 'var(--color-danger)' },
]);

const convoyTheme = [convoyColors, syntaxHighlighting(highlight)];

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
}) {
  const host = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onChange, onSave, readFile });
  handlers.current = { onChange, onSave, readFile };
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
