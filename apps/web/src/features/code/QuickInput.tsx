import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { activeEditor, symbolProvider, useCodeCommands, type CodeSymbol } from './commands';
import { fuzzyMatch, rankFiles } from './fuzzy';
import { goTo } from './go-to';

type Item = { key: string; label: string; positions?: number[]; detail?: string; run: () => void };

function Highlighted({ text, positions = [] }: { text: string; positions?: number[] }) {
  const marked = new Set(positions);
  return <>{[...text].map((char, at) => (marked.has(at) ? <mark key={at}>{char}</mark> : char))}</>;
}

/**
 * VS Code's quick input: files by default, `>` commands, `:` a line, `@` a symbol in the
 * open file. Up and Down choose, Enter runs, Esc closes.
 */
export function QuickInput({
  initial,
  findFiles,
  recent,
  open,
  close,
}: {
  initial: string;
  /** Files whose names hold the query's letters, from the repository. */
  findFiles: (query: string) => Promise<string[]>;
  /** Files open in editor tabs, offered before typing. */
  recent: string[];
  open: (path: string, line?: number) => void;
  close: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [index, setIndex] = useState(0);
  const commands = useCodeCommands();
  const [symbols, setSymbols] = useState<CodeSymbol[]>();
  const [found, setFound] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const mode = value[0] === '>' || value[0] === ':' || value[0] === '@' ? value[0] : '';
  const query = mode ? value.slice(1).trim() : value.trim();
  useEffect(() => {
    const view = activeEditor();
    const provider = symbolProvider();
    if (mode !== '@' || !view || !provider) return setSymbols(undefined);
    let live = true;
    void provider(view)
      .then((found) => live && setSymbols(found))
      .catch(() => live && setSymbols([]));
    return () => {
      live = false;
    };
  }, [mode]);
  // `path:line` opens the file at that line, as in VS Code.
  const [, name = query, line] = /^(.*?)(?::(\d+))?$/.exec(query) ?? [];
  useEffect(() => {
    if (mode || !name) return setFound([]);
    let live = true;
    const timer = setTimeout(() => {
      findFiles(name)
        .then((paths) => live && setFound(paths))
        .catch(() => live && setFound([]));
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, name]);
  const finish = (run: () => void) => () => {
    close();
    // The editor takes focus back once the input has gone.
    requestAnimationFrame(run);
  };
  const items: Item[] = useMemo(() => {
    if (mode === '>')
      return commands
        .map((command) => {
          const label = command.category ? `${command.category}: ${command.title}` : command.title;
          return { command, label, match: fuzzyMatch(query, label) };
        })
        .filter(({ match }) => match)
        .sort((a, b) => (query ? b.match!.score - a.match!.score : a.label.localeCompare(b.label)))
        .map(({ command, label, match }) => ({
          key: command.id,
          label,
          positions: match!.positions,
          detail: command.keys,
          run: finish(command.run),
        }));
    if (mode === ':') {
      const view = activeEditor();
      if (!view) return [{ key: 'none', label: 'Open a file to go to a line.', run: close }];
      const [line, column] = query.split(/[:,]/).map(Number);
      const lines = view.state.doc.lines;
      if (!query || !Number.isInteger(line) || line < 1)
        return [
          {
            key: 'hint',
            label: `Current line: ${view.state.doc.lineAt(view.state.selection.main.head).number}. Type a line number between 1 and ${lines} to navigate to.`,
            run: close,
          },
        ];
      return [
        {
          key: 'line',
          label: `Go to line ${Math.min(line, lines)}${column ? `, character ${column}` : ''}.`,
          run: finish(() => goTo(view, line, column || 1)),
        },
      ];
    }
    if (mode === '@') {
      const view = activeEditor();
      if (!view || !symbols)
        return [{ key: 'none', label: 'No symbol information for the file.', run: close }];
      return symbols
        .map((symbol) => ({ symbol, match: fuzzyMatch(query, symbol.name) }))
        .filter(({ match }) => match)
        .map(({ symbol, match }, at) => ({
          key: `${symbol.name}-${at}`,
          label: symbol.name,
          positions: match!.positions,
          detail: symbol.detail ?? symbol.kind,
          run: finish(() => {
            const line = view.state.doc.lineAt(symbol.from);
            goTo(view, line.number, symbol.from - line.from + 1);
          }),
        }));
    }
    const files = name
      ? rankFiles(name, found)
      : recent.map((path) => ({ path, positions: [] as number[] }));
    return files.map(({ path, positions }) => ({
      key: path,
      label: path,
      positions,
      run: finish(() => open(path, line ? Number(line) : undefined)),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, query, commands, symbols, found, recent]);
  const at = Math.min(index, items.length - 1);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setIndex((at + step + items.length) % Math.max(items.length, 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      items[at]?.run();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  const placeholder =
    mode === '>'
      ? 'Type the name of a command to run.'
      : 'Search files by name (append : to go to line or @ to go to symbol)';
  return (
    <div className="code-picker-backdrop" onPointerDown={close}>
      <div
        className="code-picker code-quick"
        role="dialog"
        aria-label={mode === '>' ? 'Command Palette' : 'Quick Open'}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="code-quick-options"
          aria-activedescendant={items[at] ? `code-quick-${at}` : undefined}
          placeholder={placeholder}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul id="code-quick-options" role="listbox">
          {!mode && !query && items.length > 0 && (
            <li className="code-picker-group">recently opened</li>
          )}
          {items.map((item, position) => (
            <li
              key={item.key}
              id={`code-quick-${position}`}
              role="option"
              aria-selected={position === at}
              onPointerEnter={() => setIndex(position)}
              onClick={item.run}
            >
              <span className="code-quick-label">
                <Highlighted text={item.label} positions={item.positions} />
              </span>
              {item.detail && <span>{item.detail}</span>}
            </li>
          ))}
          {items.length === 0 && <li className="code-picker-group">No matching results</li>}
        </ul>
      </div>
    </div>
  );
}
