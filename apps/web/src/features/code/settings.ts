import { indentUnit } from '@codemirror/language';
import { highlightWhitespace } from '@codemirror/view';
import { EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/** VS Code's everyday editor settings, kept per person in this browser. */
export type CodeSettings = {
  tabSize: number;
  insertSpaces: boolean;
  detectIndentation: boolean;
  wordWrap: boolean;
  fontSize: number;
  renderWhitespace: boolean;
  lineNumbers: boolean;
  autoSave: 'off' | 'afterDelay';
  systemViewPort: number;
};

export const defaultSettings: CodeSettings = {
  tabSize: 4,
  insertSpaces: true,
  detectIndentation: true,
  wordWrap: false,
  fontSize: 14,
  renderWhitespace: false,
  lineNumbers: true,
  autoSave: 'off',
  systemViewPort: 8765,
};

type Described<Key extends keyof CodeSettings> = {
  key: Key;
  title: string;
  description: string;
  options?: { value: CodeSettings[Key]; label: string }[];
  min?: number;
  max?: number;
};

/** The Settings tab's rows, in VS Code's order and words. */
export const settingRows: Described<keyof CodeSettings>[] = [
  {
    key: 'autoSave',
    title: 'Files: Auto Save',
    description: 'Saves an edited file a second after you stop typing.',
    options: [
      { value: 'off', label: 'off' },
      { value: 'afterDelay', label: 'afterDelay' },
    ],
  },
  {
    key: 'fontSize',
    title: 'Editor: Font Size',
    description: 'The size of the text, in pixels.',
    min: 8,
    max: 32,
  },
  {
    key: 'tabSize',
    title: 'Editor: Tab Size',
    description: 'The number of spaces a tab is equal to.',
    min: 1,
    max: 8,
  },
  {
    key: 'insertSpaces',
    title: 'Editor: Insert Spaces',
    description: 'Insert spaces when pressing Tab.',
  },
  {
    key: 'detectIndentation',
    title: 'Editor: Detect Indentation',
    description:
      'Use the indentation an opened file already has, overriding Tab Size and Insert Spaces.',
  },
  {
    key: 'wordWrap',
    title: 'Editor: Word Wrap',
    description: 'Wrap long lines at the editor’s width (⌥Z).',
  },
  {
    key: 'renderWhitespace',
    title: 'Editor: Render Whitespace',
    description: 'Show spaces and tabs as faint dots and arrows.',
  },
  {
    key: 'lineNumbers',
    title: 'Editor: Line Numbers',
    description: 'Show line numbers in the gutter.',
  },
  {
    key: 'systemViewPort',
    title: 'System View: Port',
    description: 'The workspace port where the system viewer runs (deepthought-graph view).',
    min: 1,
    max: 65535,
  },
];

const storageKey = 'convoy.code.settings';

export function readSettings(): CodeSettings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return { ...defaultSettings, ...(stored && typeof stored === 'object' ? stored : {}) };
  } catch {
    return defaultSettings;
  }
}

export function writeSettings(settings: CodeSettings) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
  } catch {
    // Without storage the settings last until the page closes.
  }
}

/** A file's own indentation, as VS Code detects it: tabs, or the commonest step between lines. */
export function detectIndentation(text: string) {
  let tabs = 0;
  let spaced = 0;
  const steps = new Map<number, number>();
  let previous = 0;
  for (const line of text.split('\n').slice(0, 10_000)) {
    if (!line.trim()) continue;
    const indent = /^[ \t]*/.exec(line)![0];
    if (indent.startsWith('\t')) tabs++;
    else if (indent.length > 0) spaced++;
    const width = indent.startsWith('\t') ? previous : indent.length;
    const step = Math.abs(width - previous);
    if (step > 1 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1);
    previous = width;
  }
  if (tabs === 0 && spaced === 0) return undefined;
  if (tabs > spaced) return { insertSpaces: false, tabSize: undefined };
  const [tabSize] = [...steps].sort((a, b) => b[1] - a[1])[0] ?? [];
  return { insertSpaces: true, tabSize };
}

/** The editor extensions for these settings, given the file's text for Detect Indentation. */
export function settingsExtensions(settings: CodeSettings, text: string): Extension {
  const detected = settings.detectIndentation ? detectIndentation(text) : undefined;
  const tabSize = detected?.tabSize ?? settings.tabSize;
  const spaces = detected?.insertSpaces ?? settings.insertSpaces;
  return [
    EditorState.tabSize.of(tabSize),
    indentUnit.of(spaces ? ' '.repeat(tabSize) : '\t'),
    settings.wordWrap ? EditorView.lineWrapping : [],
    settings.renderWhitespace ? highlightWhitespace() : [],
    Prec.high(EditorView.theme({ '.cm-scroller': { fontSize: `${settings.fontSize}px` } })),
    settings.lineNumbers ? [] : EditorView.theme({ '.cm-lineNumbers': { display: 'none' } }),
  ];
}
