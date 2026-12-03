import {
  addCursorAbove,
  addCursorBelow,
  copyLineDown,
  copyLineUp,
  deleteLine,
  indentSelection,
  moveLineDown,
  moveLineUp,
  selectLine,
  toggleBlockComment,
  toggleComment,
} from '@codemirror/commands';
import { foldAll, foldCode, unfoldAll, unfoldCode } from '@codemirror/language';
import { openSearchPanel, selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import type { Command } from '@codemirror/view';
import { activeEditor, registerCodeCommand } from './commands';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** A CodeMirror key such as Mod-Shift-k as VS Code shows it: ⇧⌘K on a Mac, Ctrl+Shift+K elsewhere. */
export function keyLabel(key: string) {
  return key
    .split(' ')
    .map((stroke) => {
      const parts = stroke.split('-');
      const last = parts.pop()!;
      const name = last.length === 1 ? last.toUpperCase() : last.replace('Arrow', '');
      const symbols: Record<string, string> = mac
        ? { Mod: '⌘', Ctrl: '⌃', Shift: '⇧', Alt: '⌥', Up: '↑', Down: '↓', Enter: '↩' }
        : { Mod: 'Ctrl', Up: '↑', Down: '↓' };
      const named = parts.map((part) => symbols[part] ?? part);
      const end = symbols[name] ?? name;
      return mac ? [...named, end].join('') : [...named, end].join('+');
    })
    .join(' ');
}

const editorCommands: [string, Command, string?][] = [
  ['Find', openSearchPanel, 'Mod-f'],
  ['Replace', openSearchPanel, mac ? 'Mod-Alt-f' : 'Ctrl-h'],
  ['Add Selection To Next Find Match', selectNextOccurrence, 'Mod-d'],
  ['Select All Occurrences of Find Match', selectSelectionMatches, 'Mod-Shift-l'],
  ['Add Cursor Above', addCursorAbove, 'Mod-Alt-ArrowUp'],
  ['Add Cursor Below', addCursorBelow, 'Mod-Alt-ArrowDown'],
  ['Expand Line Selection', selectLine, 'Mod-l'],
  ['Move Line Up', moveLineUp, 'Alt-ArrowUp'],
  ['Move Line Down', moveLineDown, 'Alt-ArrowDown'],
  ['Copy Line Up', copyLineUp, 'Shift-Alt-ArrowUp'],
  ['Copy Line Down', copyLineDown, 'Shift-Alt-ArrowDown'],
  ['Delete Line', deleteLine, 'Mod-Shift-k'],
  ['Toggle Line Comment', toggleComment, 'Mod-/'],
  ['Toggle Block Comment', toggleBlockComment, 'Shift-Alt-a'],
  ['Reindent Selected Lines', indentSelection],
  ['Fold', foldCode, mac ? 'Mod-Alt-[' : 'Ctrl-Shift-['],
  ['Unfold', unfoldCode, mac ? 'Mod-Alt-]' : 'Ctrl-Shift-]'],
  ['Fold All', foldAll, 'Mod-k Mod-0'],
  ['Unfold All', unfoldAll, 'Mod-k Mod-j'],
];

/** The editor's own commands in the palette; each acts on the editor last focused. */
export function registerEditorCommands() {
  const removers = editorCommands.map(([title, run, key]) =>
    registerCodeCommand({
      id: `editor.${title}`,
      title,
      category: 'Editor',
      keys: key && keyLabel(key),
      run: () => {
        const view = activeEditor();
        if (!view) return;
        view.focus();
        run(view);
      },
    }),
  );
  return () => removers.forEach((remove) => remove());
}
