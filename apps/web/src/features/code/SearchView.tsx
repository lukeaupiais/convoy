import { CaseSensitive, ChevronDown, ChevronRight, Regex, Replace, WholeWord } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../shared/lib/error';
import { matchesIn, searchRegExp, type SearchQuery } from './search';

export type SearchHit = { path: string; line: number; text: string };

/**
 * VS Code's Search view: Find in Files with Match Case, Whole Word and Regular Expression,
 * files to include, and Replace All. Results group by file; a line opens at its match.
 */
export function SearchView({
  focus,
  search,
  open,
  replace,
}: {
  /** Changes when ⌘⇧F (or ⌘⇧H, with replace shown) asks for the view again. */
  focus: { replace: boolean };
  search: (query: SearchQuery, glob?: string) => Promise<{ hits: SearchHit[]; truncated: boolean }>;
  open: (path: string, line: number, column: number) => void;
  /** Replaces in these files and says what happened. */
  replace: (query: SearchQuery, replacement: string, paths: string[]) => Promise<string>;
}) {
  const [query, setQuery] = useState<SearchQuery>({
    text: '',
    matchCase: false,
    wholeWord: false,
    regex: false,
  });
  const [include, setInclude] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [result, setResult] = useState<{ hits: SearchHit[]; truncated: boolean }>();
  const [message, setMessage] = useState('');
  // What the last Replace All did, kept until the search changes.
  const [replaced, setReplaced] = useState('');
  const [closed, setClosed] = useState(new Set<string>());
  const [round, setRound] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus.replace) setReplacing(true);
    input.current?.focus();
    input.current?.select();
  }, [focus]);
  const matcher = useMemo(() => searchRegExp(query), [query]);
  // Searches as you type, as VS Code does, once typing pauses.
  useEffect(() => {
    setMessage('');
    if (!query.text) return setResult(undefined);
    if (!matcher) return setMessage('That regular expression isn’t valid.');
    let live = true;
    const timer = setTimeout(() => {
      search(query, include.trim() || undefined)
        .then((found) => live && setResult(found))
        .catch((caught) => live && setMessage(errorMessage(caught)));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, include, matcher, round]);
  useEffect(() => setReplaced(''), [query, include]);
  const files = useMemo(() => {
    const grouped = new Map<string, SearchHit[]>();
    for (const hit of result?.hits ?? [])
      grouped.set(hit.path, [...(grouped.get(hit.path) ?? []), hit]);
    return [...grouped];
  }, [result]);
  const toggle = (key: 'matchCase' | 'wholeWord' | 'regex', label: string, Icon: typeof Regex) => (
    <button
      type="button"
      className="code-search-toggle"
      aria-label={label}
      title={label}
      aria-pressed={query[key]}
      onClick={() => setQuery({ ...query, [key]: !query[key] })}
    >
      <Icon size={15} />
    </button>
  );
  async function replaceEverything() {
    if (!query.text || files.length === 0) return;
    setReplaced(
      await replace(
        query,
        replacement,
        files.map(([path]) => path),
      ),
    );
    setRound((value) => value + 1);
  }
  return (
    <section className="code-search" aria-label="Search">
      <h2>Search</h2>
      <div className="code-search-fields">
        <button
          type="button"
          className="code-search-expand"
          aria-label={replacing ? 'Hide Replace' : 'Show Replace'}
          aria-expanded={replacing}
          onClick={() => setReplacing(!replacing)}
        >
          {replacing ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <div className="code-search-inputs">
          <div className="code-search-box">
            <input
              ref={input}
              aria-label="Search"
              placeholder="Search"
              value={query.text}
              onChange={(event) => setQuery({ ...query, text: event.target.value })}
            />
            {toggle('matchCase', 'Match Case', CaseSensitive)}
            {toggle('wholeWord', 'Match Whole Word', WholeWord)}
            {toggle('regex', 'Use Regular Expression', Regex)}
          </div>
          {replacing && (
            <div className="code-search-box">
              <input
                aria-label="Replace"
                placeholder="Replace"
                value={replacement}
                onChange={(event) => setReplacement(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey))
                    void replaceEverything();
                }}
              />
              <button
                type="button"
                className="code-search-toggle"
                aria-label="Replace All"
                title="Replace All"
                disabled={files.length === 0}
                onClick={() => void replaceEverything()}
              >
                <Replace size={15} />
              </button>
            </div>
          )}
          <input
            aria-label="Files to include"
            placeholder="files to include, such as src/** or *.ts"
            value={include}
            onChange={(event) => setInclude(event.target.value)}
          />
        </div>
      </div>
      {message && <p className="code-note">{message}</p>}
      {replaced && <p className="code-note">{replaced}</p>}
      {result && (
        <p className="code-note">
          {result.hits.length === 0
            ? 'No results found.'
            : `${result.hits.length}${result.truncated ? '+' : ''} results in ${files.length} files`}
        </p>
      )}
      <ul className="code-search-results">
        {files.map(([path, hits]) => {
          const name = path.split('/').at(-1);
          const folder = path.slice(0, -name!.length - 1);
          const open_ = !closed.has(path);
          return (
            <li key={path}>
              <button
                className="code-search-file"
                aria-expanded={open_}
                title={path}
                onClick={() =>
                  setClosed((current) => {
                    const next = new Set(current);
                    if (!next.delete(path)) next.add(path);
                    return next;
                  })
                }
              >
                {open_ ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <span>{name}</span>
                <small>{folder}</small>
                <b>{hits.length}</b>
              </button>
              {open_ && (
                <ul>
                  {hits.map((hit) => {
                    const ranges = matcher ? matchesIn(hit.text, matcher) : [];
                    const [start, end] = ranges[0] ?? [0, 0];
                    // Long lines show from a little before the first match.
                    const from = hit.text.length > 60 ? Math.max(0, start - 20) : 0;
                    return (
                      <li key={hit.line}>
                        <button
                          title={`${path}:${hit.line}`}
                          onClick={() => open(path, hit.line, start + 1)}
                        >
                          {from > 0 && '…'}
                          {hit.text.slice(from, start).trimStart()}
                          <mark>{hit.text.slice(start, end)}</mark>
                          {hit.text.slice(end)}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
