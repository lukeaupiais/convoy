import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { SymbolIcon } from './SymbolIcon';
import type { CodeSymbol } from './lsp/symbols';

/**
 * VS Code's Outline: the open file's symbols from its language server, nested as the server
 * nests them. It refreshes a moment after typing stops.
 */
export function Outline({
  path,
  version,
  symbolsOf,
  reveal,
}: {
  path?: string;
  /** Changes whenever the open file's text or its server does. */
  version: string;
  symbolsOf: (path: string) => Promise<CodeSymbol[]>;
  reveal: (path: string, symbol: CodeSymbol) => void;
}) {
  const [open, setOpen] = useState(true);
  const [symbols, setSymbols] = useState<CodeSymbol[]>([]);
  const [folded, setFolded] = useState(new Set<string>());
  useEffect(() => {
    if (!path || !open) return setSymbols([]);
    let live = true;
    const timer = setTimeout(
      () =>
        void symbolsOf(path)
          .then((found) => live && setSymbols(found))
          .catch(() => {}),
      400,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, version, open]);
  const rows = (list: CodeSymbol[], depth: number, parent: string): ReactNode =>
    list.map((symbol, index) => {
      const key = `${parent}/${symbol.name}:${index}`;
      const shut = folded.has(key);
      return (
        <li key={key}>
          <button
            className="code-outline-row"
            style={{ paddingLeft: 8 + depth * 12 }}
            title={symbol.detail ? `${symbol.name} ${symbol.detail}` : symbol.name}
            onClick={() => reveal(path!, symbol)}
          >
            <span
              className="code-outline-twisty"
              aria-hidden={!symbol.children.length}
              onClick={(event) => {
                if (!symbol.children.length) return;
                event.stopPropagation();
                setFolded((current) => {
                  const next = new Set(current);
                  if (!next.delete(key)) next.add(key);
                  return next;
                });
              }}
            >
              {symbol.children.length > 0 &&
                (shut ? <ChevronRight size={14} /> : <ChevronDown size={14} />)}
            </span>
            <SymbolIcon kind={symbol.kind} />
            <span className="code-outline-name">{symbol.name}</span>
            {symbol.detail && <span className="code-outline-detail">{symbol.detail}</span>}
          </button>
          {!shut && symbol.children.length > 0 && <ul>{rows(symbol.children, depth + 1, key)}</ul>}
        </li>
      );
    });
  return (
    <section className="code-outline" aria-label="Outline">
      <button className="code-section-title" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        Outline
      </button>
      {open &&
        (symbols.length ? (
          <ul className="code-outline-list">{rows(symbols, 0, '')}</ul>
        ) : (
          <p className="code-note">
            {path
              ? 'The open file has no symbols, or no language server describes them.'
              : 'Open a file to see its symbols.'}
          </p>
        ))}
    </section>
  );
}
