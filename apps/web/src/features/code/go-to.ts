import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/** Moves an editor's cursor to a line and column, both counted from 1. */
export function goTo(view: EditorView, line: number, column = 1) {
  const target = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
  const at = Math.min(target.from + Math.max(0, column - 1), target.to);
  view.dispatch({
    selection: EditorSelection.cursor(at),
    effects: EditorView.scrollIntoView(at, { y: 'center' }),
  });
  view.focus();
}
