import type { Extension as EditorExtension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { IconFor } from './file-icons';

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
  load?: () => Promise<EditorExtension>;
  /** Colour themes it adds to Select Color Theme. */
  themes?: ColorTheme[];
  /** File icons for the explorer and tabs, as a VS Code file icon theme. */
  icons?: () => Promise<IconFor>;
  /** Comes installed, as VS Code's own extensions do: it can be turned off but not uninstalled. */
  builtIn?: boolean;
};

/** A colour theme for the editor. The editor keeps Convoy's own colours until one is picked. */
export type ColorTheme = { id: string; label: string; load: () => Promise<EditorExtension> };

const themeExtension = (
  id: string,
  name: string,
  description: string,
  themes: ColorTheme[],
): CodeExtension => ({
  id,
  name,
  publisher: 'uiw',
  source: `@uiw/codemirror-theme-${id.replace(/-theme$/, '')} · MIT`,
  description,
  details: [
    `Adds ${themes.map((theme) => theme.label).join(' and ')} to Select Color Theme`,
    'Arrow through the list to preview a theme, Enter to keep it, Esc to go back',
    'Colours the editor only; the rest of Convoy keeps its own look',
  ],
  themes,
});

/** The open editor's save, so commands such as Vim's `:w` can reach it. */
export const editorSave = new WeakMap<EditorView, () => void>();
/** The open editor's file path, for extensions that act by language. */
export const editorPath = new WeakMap<EditorView, string>();
/** Reads another file of the repository, such as a formatter's settings. */
export const editorReadFile = new WeakMap<
  EditorView,
  (path: string) => Promise<string | undefined>
>();

export const catalog: CodeExtension[] = [
  {
    id: 'material-icon-theme',
    name: 'Material Icon Theme',
    publisher: 'PKief',
    source: 'material-icon-theme · MIT',
    description: 'Material Design icons for files and folders',
    details: [
      'An icon for each file type in the explorer, editor tabs and source control',
      'Folders such as src, tests, docs and .github get their own icons',
      'Disable it for plain names, as VS Code’s None icon theme shows',
    ],
    icons: async () => (await import('./material-icons')).materialIcons,
    builtIn: true,
  },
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
  {
    id: 'prettier',
    name: 'Prettier',
    publisher: 'prettier',
    source: 'prettier · MIT',
    description: 'Format a file with Prettier, on save or with ⇧⌥F',
    details: [
      'Formats JavaScript, TypeScript, JSON, CSS, HTML, Markdown and YAML',
      'Runs when you save, and on ⇧⌥F',
      'Uses the repository’s .prettierrc or the "prettier" key in package.json',
      'A file with a syntax error is saved as written',
    ],
    load: async () =>
      (await import('./prettier-format')).prettierKeys(
        (view) => editorPath.get(view),
        (view) => editorSave.get(view)?.(),
        (view, path) => editorReadFile.get(view)?.(path) ?? Promise.resolve(undefined),
      ),
  },
  {
    id: 'indent-guides',
    name: 'Indent Guides',
    publisher: 'replit',
    source: '@replit/codemirror-indentation-markers · MIT',
    description: 'Lines that show each indentation level',
    details: ['A faint line for each indentation level', 'The block around the cursor is brighter'],
    load: async () => (await import('@replit/codemirror-indentation-markers')).indentationMarkers(),
  },
  {
    id: 'minimap',
    name: 'Minimap',
    publisher: 'replit',
    source: '@replit/codemirror-minimap · MIT',
    description: 'A code overview beside the scrollbar',
    details: ['An overview of the whole file at the right edge', 'Drag the overlay to scroll'],
    load: async () =>
      (await import('@replit/codemirror-minimap')).showMinimap.compute([], () => ({
        create: () => ({ dom: document.createElement('div') }),
        displayText: 'blocks',
        showOverlay: 'always',
      })),
  },
  themeExtension('github-theme', 'GitHub Theme', 'GitHub Dark and Light colour themes', [
    {
      id: 'github-dark',
      label: 'GitHub Dark',
      load: async () => (await import('@uiw/codemirror-theme-github')).githubDark,
    },
    {
      id: 'github-light',
      label: 'GitHub Light',
      load: async () => (await import('@uiw/codemirror-theme-github')).githubLight,
    },
  ]),
  themeExtension('dracula-theme', 'Dracula Theme', 'The Dracula dark colour theme', [
    {
      id: 'dracula',
      label: 'Dracula',
      load: async () => (await import('@uiw/codemirror-theme-dracula')).dracula,
    },
  ]),
  themeExtension('nord-theme', 'Nord Theme', 'An arctic, north-bluish colour theme', [
    {
      id: 'nord',
      label: 'Nord',
      load: async () => (await import('@uiw/codemirror-theme-nord')).nord,
    },
  ]),
  themeExtension('tokyo-night-theme', 'Tokyo Night Theme', 'The Tokyo Night colour theme', [
    {
      id: 'tokyo-night',
      label: 'Tokyo Night',
      load: async () => (await import('@uiw/codemirror-theme-tokyo-night')).tokyoNight,
    },
  ]),
  themeExtension('solarized-theme', 'Solarized Theme', 'Solarized Dark and Light colour themes', [
    {
      id: 'solarized-dark',
      label: 'Solarized Dark',
      load: async () => (await import('@uiw/codemirror-theme-solarized')).solarizedDark,
    },
    {
      id: 'solarized-light',
      label: 'Solarized Light',
      load: async () => (await import('@uiw/codemirror-theme-solarized')).solarizedLight,
    },
  ]),
];

const storageKey = 'convoy.code.extensions.v1';

/** What this person installed, and whether each is on. Kept in this browser, as VS Code keeps it per machine. */
export type Installed = Record<string, { enabled: boolean }>;

// Built-in extensions start on until the person turns one off.
const builtIns: Installed = Object.fromEntries(
  catalog.filter((extension) => extension.builtIn).map(({ id }) => [id, { enabled: true }]),
);

export function readInstalled(): Installed {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return { ...builtIns, ...(value && typeof value === 'object' ? (value as Installed) : {}) };
  } catch {
    return builtIns;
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
    enabled.map((extension) => extension.load?.().catch(() => [] as EditorExtension) ?? []),
  );
  return loaded;
}

/** The themes the person can pick from: those of the theme extensions they have on. */
export function enabledThemes(installed: Installed) {
  return catalog
    .filter((extension) => installed[extension.id]?.enabled)
    .flatMap((extension) => (extension.themes ?? []).map((theme) => ({ extension, theme })));
}

/** The file icons of the first enabled icon theme; none shows names alone. */
export async function loadIcons(installed: Installed): Promise<IconFor | undefined> {
  const theme = catalog.find((extension) => extension.icons && installed[extension.id]?.enabled);
  return theme?.icons?.().catch(() => undefined);
}

const themeKey = 'convoy.code.theme.v1';

/** The picked colour theme; none means Convoy Dark. */
export function readTheme() {
  try {
    return localStorage.getItem(themeKey) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeTheme(id?: string) {
  try {
    if (id) localStorage.setItem(themeKey, id);
    else localStorage.removeItem(themeKey);
  } catch {
    // Without storage the choice lasts until the page closes.
  }
}
