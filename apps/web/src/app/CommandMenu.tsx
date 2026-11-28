import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { commandItems, type CommandSource, type CommandTarget } from './command-menu';
import './command-menu.css';

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

export function CommandMenu({
  source,
  onRun,
  onClose,
}: {
  source: CommandSource;
  onRun: (target: CommandTarget) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const items = useMemo(() => commandItems(source, query), [source, query]);
  const index = Math.min(active, Math.max(items.length - 1, 0));

  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${index}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  function run(at: number) {
    const item = items[at];
    if (!item) return;
    onClose();
    onRun(item.target);
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((index + step + items.length) % Math.max(items.length, 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(index);
    }
  }

  let group = '';
  return (
    <div className="command-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="command-menu"
        role="dialog"
        aria-modal="true"
        aria-label="Go to"
        onKeyDown={onKeyDown}
      >
        <label className="command-input">
          <Search size={16} aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={items[index] ? `command-${index}` : undefined}
            placeholder="Search tickets or go to a page"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
          <kbd>esc</kbd>
        </label>
        <div className="command-results" id="command-results" role="listbox" ref={list}>
          {items.length === 0 && <p className="command-empty">Nothing matches “{query.trim()}”.</p>}
          {items.map((item, at) => {
            const heading = item.group !== group ? (group = item.group) : '';
            return (
              <React.Fragment key={item.id}>
                {heading && <h3 role="presentation">{heading}</h3>}
                <div
                  id={`command-${at}`}
                  data-index={at}
                  role="option"
                  aria-selected={at === index}
                  className="command-item"
                  onMouseMove={() => at !== index && setActive(at)}
                  onClick={() => run(at)}
                >
                  <span className="command-tag">{item.tag}</span>
                  <span className="command-label">
                    <Highlight text={item.label} query={query} />
                  </span>
                  <span className="command-meta">{item.meta}</span>
                </div>
              </React.Fragment>
            );
          })}
        </div>
        <footer>
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>↵</kbd> open
          </span>
          <span>
            <kbd>⌘</kbd> <kbd>K</kbd> open from anywhere
          </span>
        </footer>
      </div>
    </div>
  );
}
