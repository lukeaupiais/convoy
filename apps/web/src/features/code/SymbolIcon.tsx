import { Box, Braces, Hash, Key, Shapes, SquareFunction, Type, Variable } from 'lucide-react';

/** One icon per family of LSP symbol kinds, as VS Code's outline groups them. */
export function SymbolIcon({ kind }: { kind: number }) {
  const props = { size: 14, className: `code-symbol-icon is-kind-${kind}`, 'aria-hidden': true };
  if ([6, 9, 12, 24, 25].includes(kind)) return <SquareFunction {...props} />;
  if ([5, 23].includes(kind)) return <Box {...props} />;
  if ([11, 26].includes(kind)) return <Type {...props} />;
  if ([7, 8, 20].includes(kind)) return <Key {...props} />;
  if ([10, 22, 16].includes(kind)) return <Hash {...props} />;
  if ([2, 3, 4, 19].includes(kind)) return <Braces {...props} />;
  if ([13, 14].includes(kind)) return <Variable {...props} />;
  return <Shapes {...props} />;
}
