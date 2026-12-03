import type { Extension as EditorExtension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

/** An extension from Code's catalog: an open-source CodeMirror package that ships with Convoy. */
export type CodeExtension = {
  id: string;
  name: string;
  publisher: string;
  /** The npm package it comes from, shown on its page. */
  source: string;
  description: string;
  /** What it adds, one line each, for its page. */
  details: string[];
  /** Loaded only once someone installs it, so the catalog costs nothing up front. */
  load: () => Promise<EditorExtension>;
};

/** The open editor's save, so commands such as Vim's `:w` can reach it. */
export const editorSave = new WeakMap<EditorView, () => void>();

export const catalog: CodeExtension[] = [
  {
    id: 'vim',
    name: 'Vim',
    publisher: 'replit',
    source: '@replit/codemirror-vim · MIT',
    description: 'Vim keybindings: modes, motions, registers and :commands',
    details: [
      'Normal, Insert, Visual and Visual-line modes, shown below the editor',
      'Motions and text objects such as w, b, ci" and dap',
      'Search with / and n, macros with q, registers and . to repeat',
      ':w saves the file, the same as ⌘S',
    ],
    load: async () => {
      const { vim, Vim } = await import('@replit/codemirror-vim');
      Vim.defineEx('write', 'w', (cm: { cm6: EditorView }) => editorSave.get(cm.cm6)?.());
      return vim({ status: true });
    },
  },
  {
    id: 'emacs',
    name: 'Emacs Keymap',
    publisher: 'replit',
    source: '@replit/codemirror-emacs · MIT',
    description: 'Emacs keybindings for the editor',
    details: [
      'Movement with C-f, C-b, C-n, C-p, C-a and C-e',
      'Kill and yank with C-k, C-w and C-y, and the mark with C-Space',
      'Incremental search with C-s and C-r',
    ],
    load: async () => (await import('@replit/codemirror-emacs')).emacs(),
  },
];

const storageKey = 'convoy.code.extensions.v1';

/** What this person installed, and whether each is on. Kept in this browser, as VS Code keeps it per machine. */
export type Installed = Record<string, { enabled: boolean }>;

export function readInstalled(): Installed {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return value && typeof value === 'object' ? (value as Installed) : {};
  } catch {
    return {};
  }
}

export function writeInstalled(installed: Installed) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(installed));
  } catch {
    // Without storage the choice lasts until the page closes.
  }
}

/** Loads the enabled extensions, keymaps first so they win over the editor's own keys. */
export async function loadEnabled(installed: Installed): Promise<EditorExtension[]> {
  const enabled = catalog.filter((extension) => installed[extension.id]?.enabled);
  const loaded = await Promise.all(
    enabled.map((extension) => extension.load().catch(() => [] as EditorExtension)),
  );
  return loaded;
}
