import { LSPPlugin } from '@codemirror/lsp-client';
import { Prec } from '@codemirror/state';
import { keymap, showDialog, type EditorView } from '@codemirror/view';

type Position = { line: number; character: number };
export type TextEdit = { range: { start: Position; end: Position }; newText: string };
type WorkspaceEdit = {
  changes?: Record<string, TextEdit[]>;
  documentChanges?: ({ textDocument?: { uri: string }; edits?: TextEdit[] } | { kind: string })[];
};

/** A server's edit, by file; servers send either `changes` or `documentChanges`. */
export function editsByFile(edit: WorkspaceEdit | null) {
  const files = new Map<string, TextEdit[]>();
  for (const [uri, edits] of Object.entries(edit?.changes ?? {})) files.set(uri, edits);
  for (const change of edit?.documentChanges ?? [])
    if ('edits' in change && change.textDocument && change.edits)
      files.set(change.textDocument.uri, [
        ...(files.get(change.textDocument.uri) ?? []),
        ...change.edits,
      ]);
  return files;
}

/** Applies a file's edits to its text, last first, so earlier positions stay where they were. */
export function applyTextEdits(text: string, edits: TextEdit[]) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  const offset = ({ line, character }: Position) =>
    line >= starts.length ? text.length : Math.min(starts[line] + character, text.length);
  return [...edits]
    .map((edit) => ({
      from: offset(edit.range.start),
      to: offset(edit.range.end),
      text: edit.newText,
    }))
    .sort((a, b) => b.from - a.from)
    .reduce((result, edit) => result.slice(0, edit.from) + edit.text + result.slice(edit.to), text);
}

async function rename(
  view: EditorView,
  pos: number,
  newName: string,
  editOther: (uri: string, edits: TextEdit[]) => Promise<void>,
) {
  const plugin = LSPPlugin.get(view);
  if (!plugin) return;
  plugin.client.sync();
  try {
    const answer = await plugin.client.request<unknown, WorkspaceEdit | null>(
      'textDocument/rename',
      { textDocument: { uri: plugin.uri }, position: plugin.toPosition(pos), newName },
    );
    for (const [uri, edits] of editsByFile(answer)) {
      const open = plugin.client.workspace.getFile(uri)?.getView();
      if (!open) {
        await editOther(uri, edits);
        continue;
      }
      open.dispatch({
        changes: edits.map((edit) => ({
          from: plugin.fromPosition(edit.range.start, open.state.doc),
          to: plugin.fromPosition(edit.range.end, open.state.doc),
          insert: edit.newText,
        })),
        userEvent: 'rename',
      });
    }
  } catch (caught) {
    plugin.reportError('Rename failed', caught);
  }
}

/**
 * F2 renames the symbol everywhere the server finds it, as VS Code does: files that aren't in
 * the editor open in tabs with the change, unsaved, so it can be reviewed and saved.
 */
export function renameEverywhere(editOther: (uri: string, edits: TextEdit[]) => Promise<void>) {
  return Prec.high(
    keymap.of([
      {
        key: 'F2',
        preventDefault: true,
        run(view) {
          const plugin = LSPPlugin.get(view);
          const word = view.state.wordAt(view.state.selection.main.head);
          if (!plugin || !word || !plugin.client.serverCapabilities?.renameProvider) return false;
          const { close, result } = showDialog(view, {
            label: 'New name',
            input: { name: 'name', value: view.state.sliceDoc(word.from, word.to) },
            focus: true,
            submitLabel: 'Rename',
            class: 'cm-lsp-rename-panel',
          });
          void result.then((form) => {
            view.dispatch({ effects: close });
            const name = (form?.elements.namedItem('name') as HTMLInputElement | null)?.value;
            if (name?.trim()) void rename(view, word.from, name.trim(), editOther);
          });
          return true;
        },
      },
    ]),
  );
}
