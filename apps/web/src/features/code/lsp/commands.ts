import { keymap, type EditorView } from '@codemirror/view';
import { activeEditor, registerCodeCommand } from '../commands';
import { keyLabel } from '../editor-commands';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

// The language features a key reaches, listed in the palette as VS Code lists them.
const languageCommands: [string, string][] = [
  ['Go to Definition', 'F12'],
  ['Go to References', 'Shift-F12'],
  ['Rename Symbol', 'F2'],
  ['Format Document', 'Shift-Alt-f'],
  ['Trigger Parameter Hints', 'Mod-Shift-Space'],
];

/**
 * Runs what the key would run in the editor, highest precedence first, so the palette does what
 * the key does: Prettier formats the files it knows and the language server the rest.
 */
function runKey(view: EditorView, key: string) {
  for (const bindings of view.state.facet(keymap))
    for (const binding of bindings) {
      const bound = (mac ? binding.mac : (binding.win ?? binding.linux)) ?? binding.key;
      if (bound === key && binding.run?.(view)) return true;
    }
  return false;
}

/** The language server's commands in the palette; each acts on the editor last focused. */
export function registerLanguageCommands() {
  const removers = languageCommands.map(([title, key]) =>
    registerCodeCommand({
      id: `editor.language.${title}`,
      title,
      category: 'Editor',
      keys: keyLabel(key),
      run: () => {
        const view = activeEditor();
        if (!view) return;
        view.focus();
        runKey(view, key);
      },
    }),
  );
  return () => removers.forEach((remove) => remove());
}
