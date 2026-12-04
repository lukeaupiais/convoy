import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

// Size and type stay Convoy's whatever colour theme is picked.
export const layout = EditorView.theme({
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

/** Convoy's own colours, used unless a colour theme is picked. */
export const convoyTheme = [convoyColors, syntaxHighlighting(highlight)];
