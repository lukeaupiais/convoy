import { useSyncExternalStore } from 'react';
import type { EditorView } from '@codemirror/view';

/** A command in Code's Command Palette. `keys` is only the label shown beside it. */
export type CodeCommand = {
  id: string;
  title: string;
  category?: string;
  keys?: string;
  run: () => void;
};

const registered = new Map<string, CodeCommand>();
let snapshot: CodeCommand[] = [];
const listeners = new Set<() => void>();
const changed = () => {
  snapshot = [...registered.values()];
  listeners.forEach((listener) => listener());
};

/**
 * Adds a command to the palette until the returned function removes it. A later command with
 * the same id replaces the earlier one.
 */
export function registerCodeCommand(command: CodeCommand) {
  registered.set(command.id, command);
  changed();
  return () => {
    if (registered.get(command.id) !== command) return;
    registered.delete(command.id);
    changed();
  };
}

export function useCodeCommands() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

let current: EditorView | undefined;
/** The editor last focused, which palette commands such as Go to Line act on. */
export const activeEditor = () => (current?.dom.isConnected ? current : undefined);
export function setActiveEditor(view: EditorView | undefined) {
  current = view;
}

/** A symbol for Quick Open's @ mode, given by language support when it has one. */
export type CodeSymbol = { name: string; kind?: string; detail?: string; from: number };
export type SymbolProvider = (view: EditorView) => Promise<CodeSymbol[]>;
let symbols: SymbolProvider | undefined;
export const symbolProvider = () => symbols;
/** Lets language support answer Go to Symbol (⌘⇧O, or @ in Quick Open). */
export function setSymbolProvider(provider: SymbolProvider | undefined) {
  symbols = provider;
}
