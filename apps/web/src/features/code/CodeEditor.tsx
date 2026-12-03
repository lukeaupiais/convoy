import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { tags } from '@lezer/highlight';

const theme = EditorView.theme(
  {
    '&': { height: '100%', color: 'var(--color-text)', backgroundColor: 'var(--color-surface)' },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      fontSize: 'var(--text-md)',
      lineHeight: '1.6',
    },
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

/** CodeMirror, read-only for now, with the file's language loaded from its name. */
export function CodeEditor({ path, text }: { path: string; text: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const language = new Compartment();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          basicSetup,
          theme,
          syntaxHighlighting(highlight),
          EditorState.readOnly.of(true),
          language.of([]),
        ],
      }),
    });
    let live = true;
    void LanguageDescription.matchFilename(languages, path)
      ?.load()
      .then((support) => {
        if (live) view.dispatch({ effects: language.reconfigure(support) });
      })
      .catch(() => {});
    return () => {
      live = false;
      view.destroy();
    };
  }, [path, text]);
  return <div className="code-editor" ref={host} />;
}
