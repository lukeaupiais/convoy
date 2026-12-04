import { Prec, type Extension as EditorExtension } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import type { Plugin } from 'prettier';

/** Prettier's parser and the plugins it needs, by file extension. */
const parsers: Record<string, { parser: string; plugins: () => Promise<Plugin[]> }> = {};
const add = (extensions: string[], parser: string, plugins: () => Promise<Plugin[]>) =>
  extensions.forEach((extension) => (parsers[extension] = { parser, plugins }));
const estree = () => import('prettier/plugins/estree').then((module) => module as Plugin);
add(['js', 'jsx', 'mjs', 'cjs'], 'babel', async () => [
  (await import('prettier/plugins/babel')) as Plugin,
  await estree(),
]);
add(['ts', 'tsx', 'mts', 'cts'], 'typescript', async () => [
  (await import('prettier/plugins/typescript')) as Plugin,
  await estree(),
]);
add(['json'], 'json', async () => [
  (await import('prettier/plugins/babel')) as Plugin,
  await estree(),
]);
add(['css', 'scss', 'less'], 'css', async () => [
  (await import('prettier/plugins/postcss')) as Plugin,
]);
add(['html', 'htm'], 'html', async () => [(await import('prettier/plugins/html')) as Plugin]);
add(['md', 'markdown'], 'markdown', async () => [
  (await import('prettier/plugins/markdown')) as Plugin,
]);
add(['yml', 'yaml'], 'yaml', async () => [(await import('prettier/plugins/yaml')) as Plugin]);

type ReadFile = (view: EditorView, path: string) => Promise<string | undefined>;

/** The repository's own Prettier settings, from .prettierrc (JSON) or package.json. */
async function settings(view: EditorView, read: ReadFile) {
  for (const [path, pick] of [
    ['.prettierrc', (value: Record<string, unknown>) => value],
    ['.prettierrc.json', (value: Record<string, unknown>) => value],
    ['package.json', (value: Record<string, unknown>) => value.prettier],
  ] as const) {
    try {
      const text = await read(view, path);
      const found = text === undefined ? undefined : pick(JSON.parse(text));
      if (found && typeof found === 'object') return found as Record<string, unknown>;
    } catch {
      // Missing or not JSON (YAML and JS configs aren't read): try the next place.
    }
  }
  return {};
}

const parserFor = (path: string) => parsers[path.split('.').at(-1)?.toLowerCase() ?? ''];

/** Formats the open file in place. Files Prettier doesn't know, or can't parse, stay as they are. */
async function format(view: EditorView, path: string, read: ReadFile) {
  const known = parserFor(path);
  if (!known) return;
  const before = view.state.doc.toString();
  try {
    const { format: run } = await import('prettier/standalone');
    const after = await run(before, {
      ...(await settings(view, read)),
      parser: known.parser,
      plugins: await known.plugins(),
      filepath: path,
    });
    // Typing while Prettier ran wins: the result is dropped rather than overwrite it.
    if (after === before || view.state.doc.toString() !== before) return;
    view.dispatch({ changes: { from: 0, to: before.length, insert: after } });
  } catch {
    // A syntax error leaves the file as written, as VS Code does.
  }
}

/**
 * ⇧⌥F formats the file, and saving formats it first, as with VS Code's format on save. Prettier
 * is the formatter for the languages it knows; the language server formats the others.
 */
export function prettierKeys(
  pathOf: (view: EditorView) => string | undefined,
  save: (view: EditorView) => void,
  read: ReadFile,
): EditorExtension {
  return Prec.highest(
    keymap.of([
      {
        key: 'Shift-Alt-f',
        run: (view) => {
          const path = pathOf(view);
          if (!path || !parserFor(path)) return false;
          void format(view, path, read);
          return true;
        },
      },
      {
        key: 'Mod-s',
        run: (view) => {
          const path = pathOf(view);
          void (path ? format(view, path, read) : Promise.resolve()).then(() => save(view));
          return true;
        },
      },
    ]),
  );
}
