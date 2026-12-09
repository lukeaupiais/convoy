import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { tags } from '@lezer/highlight';

// The page as it reads: page font, headings at their real size, Markdown marks faint.
const prose = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '24px', fontWeight: '650' },
  { tag: tags.heading2, fontSize: '19px', fontWeight: '650' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: '650' },
  { tag: tags.strong, fontWeight: '650' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--color-accent)' },
  { tag: tags.url, color: 'var(--color-text-subtle)' },
  { tag: tags.monospace, fontFamily: 'var(--font-mono)', fontSize: '13px' },
  { tag: [tags.processingInstruction, tags.contentSeparator], color: 'var(--color-text-subtle)' },
  { tag: tags.quote, color: 'var(--color-text-muted)' },
]);

const page = EditorView.theme({
  '&': { color: 'var(--color-text)', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', fontSize: '15px', lineHeight: '1.85' },
  '.cm-content': { padding: '0 0 40px', minHeight: '320px', caretColor: 'var(--color-text)' },
  '.cm-line': { padding: '0' },
  '.cm-cursor': { borderLeftColor: 'var(--color-text)' },
  '.cm-placeholder': { color: 'var(--color-text-subtle)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'var(--color-surface-selected)',
  },
});

/** Writes a wiki page's Markdown in place, looking like the page it makes. */
export function WikiWriter({
  value,
  onChange,
  onView,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Hands over the editor, for inserting text at the cursor. */
  onView?: (view: EditorView | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown(),
          syntaxHighlighting(prose),
          page,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Page text', 'aria-multiline': 'true' }),
          placeholder('Write something, in Markdown if you like…'),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) change.current(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    onView?.(v);
    return () => {
      onView?.(null);
      v.destroy();
      view.current = null;
    };
    // The editor owns its text after mount; outside changes come through `value` below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value)
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);
  return <div className="wiki-writer" ref={host} />;
}
