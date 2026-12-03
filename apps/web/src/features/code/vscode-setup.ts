import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  lineComment,
  lineUncomment,
  selectLine,
  toggleBlockComment,
} from '@codemirror/commands';
import {
  bracketMatching,
  defaultHighlightStyle,
  foldAll,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
  unfoldAll,
} from '@codemirror/language';
import { lintKeymap } from '@codemirror/lint';
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from '@codemirror/search';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  type Command,
} from '@codemirror/view';

/** ⌘⇧Enter: a new line above each cursor, indented like the line it was on. */
const insertLineAbove: Command = (view) => {
  if (view.state.readOnly) return false;
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const line = state.doc.lineAt(range.head);
      const indent = /^\s*/.exec(line.text)![0];
      return {
        changes: { from: line.from, insert: indent + state.lineBreak },
        range: EditorSelection.cursor(line.from + indent.length),
      };
    }),
  );
  return true;
};

/** ⇧⌥I: a cursor at the end of every line the selection covers. */
const cursorsAtLineEnds: Command = (view) => {
  const { state } = view;
  const ranges = state.selection.ranges.flatMap((range) => {
    if (range.empty) return [range];
    const first = state.doc.lineAt(range.from).number;
    const last = state.doc.lineAt(range.to).number;
    return Array.from({ length: last - first + 1 }, (_, index) =>
      EditorSelection.cursor(state.doc.line(first + index).to),
    );
  });
  view.dispatch({ selection: EditorSelection.create(ranges) });
  return true;
};

/**
 * VS Code's own bindings where CodeMirror's differ. CodeMirror's defaults already match
 * VS Code for ⌘D, ⌘⇧L, ⌥↑↓ move line, ⇧⌥↑↓ copy line, ⌘⌥↑↓ add cursor, ⌘/ comment,
 * ⇧⌘K delete line, ⌘Enter, ⌘[ ⌘], ⌘⇧\ and folding with ⌘⌥[ ⌘⌥].
 */
const vscodeKeymap = keymap.of([
  { key: 'Mod-l', run: selectLine, preventDefault: true },
  { key: 'Mod-Shift-Enter', run: insertLineAbove, preventDefault: true },
  { key: 'Shift-Alt-i', run: cursorsAtLineEnds, preventDefault: true },
  { key: 'Shift-Alt-a', run: toggleBlockComment, preventDefault: true },
  { key: 'Mod-k Mod-c', run: lineComment, preventDefault: true },
  { key: 'Mod-k Mod-u', run: lineUncomment, preventDefault: true },
  { key: 'Mod-k Mod-0', run: foldAll, preventDefault: true },
  { key: 'Mod-k Mod-j', run: unfoldAll, preventDefault: true },
  // Find and Replace share one panel, which has the replace field.
  { key: 'Ctrl-h', mac: 'Mod-Alt-f', run: openSearchPanel, preventDefault: true },
]);

/**
 * CodeMirror's basic setup with VS Code's mouse and keys: ⌥-click adds a cursor, ⇧⌥-drag
 * selects a column, Tab indents, and Find opens at the top of the editor.
 */
export const vscodeSetup: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  EditorView.clickAddsSelectionRange.of((event) => event.altKey && !event.shiftKey),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection({ eventFilter: (event) => event.altKey && event.shiftKey }),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  search({ top: true }),
  vscodeKeymap,
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    ...lintKeymap,
    indentWithTab,
  ]),
];
