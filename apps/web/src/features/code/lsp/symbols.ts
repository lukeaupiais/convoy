type Position = { line: number; character: number };
type Range = { start: Position; end: Position };

/** A symbol of the open file, as the Outline and Go to Symbol list it. */
export type CodeSymbol = {
  name: string;
  detail?: string;
  kind: number;
  /** Where the cursor goes: the symbol's name. */
  at: Position;
  children: CodeSymbol[];
};

type DocumentSymbol = {
  name: string;
  detail?: string;
  kind: number;
  range: Range;
  selectionRange: Range;
  children?: DocumentSymbol[];
};
type SymbolInformation = {
  name: string;
  kind: number;
  containerName?: string;
  location: { range: Range };
};

const tree = (symbol: DocumentSymbol): CodeSymbol => ({
  name: symbol.name,
  detail: symbol.detail,
  kind: symbol.kind,
  at: symbol.selectionRange.start,
  children: (symbol.children ?? []).map(tree),
});

/** Servers answer with a tree or a flat list; a flat list keeps its order and no nesting. */
export function normalizeSymbols(answer: (DocumentSymbol | SymbolInformation)[] | null) {
  return (answer ?? []).map((symbol) =>
    'location' in symbol
      ? {
          name: symbol.name,
          detail: symbol.containerName,
          kind: symbol.kind,
          at: symbol.location.range.start,
          children: [],
        }
      : tree(symbol),
  );
}

/** Every symbol, outermost first, with the names of what contains it. */
export function flatten(
  symbols: CodeSymbol[],
  container = '',
): (CodeSymbol & { container: string })[] {
  return symbols.flatMap((symbol) => [
    { ...symbol, container },
    ...flatten(symbol.children, container ? `${container}.${symbol.name}` : symbol.name),
  ]);
}

/** LSP SymbolKind names, as Go to Symbol labels them. */
export const kindNames: Record<number, string> = {
  1: 'file',
  2: 'module',
  3: 'namespace',
  4: 'package',
  5: 'class',
  6: 'method',
  7: 'property',
  8: 'field',
  9: 'constructor',
  10: 'enum',
  11: 'interface',
  12: 'function',
  13: 'variable',
  14: 'constant',
  15: 'string',
  16: 'number',
  17: 'boolean',
  18: 'array',
  19: 'object',
  20: 'key',
  21: 'null',
  22: 'enum member',
  23: 'struct',
  24: 'event',
  25: 'operator',
  26: 'type parameter',
};
