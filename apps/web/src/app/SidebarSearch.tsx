import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, MessageSquare, Search, SquareMinus } from 'lucide-react';
import type { RuntimeState } from '../shared/api/runtime';
import { command } from '../shared/api/runtime';
import { wikiHref } from '../features/knowledge';
import { highlight, matchTickets, matchTitles } from '../shared/lib/search-match';
import './sidebar-search.css';

type Result = {
  key: string;
  group: 'Tickets' | 'Chats' | 'Wiki';
  title: string;
  meta?: string;
  open: () => void;
};
type WikiPage = { pageId: string; collectionId: string; title: string };

type Props = {
  state: RuntimeState | null;
  projectId?: string;
  collapsed: boolean;
  expand: () => void;
  openTicket: (id: number) => void;
  openChat: (id: string) => void;
};

/** One box that finds tickets, chats and wiki pages by title. */
export function SidebarSearch({
  state,
  projectId,
  collapsed,
  expand,
  openTicket,
  openChat,
}: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pages, setPages] = useState<WikiPage[]>([]);
  const [focusAfterExpand, setFocusAfterExpand] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const q = query.trim();

  useEffect(() => {
    if (!focusAfterExpand || collapsed) return;
    input.current?.focus();
    setFocusAfterExpand(false);
  }, [collapsed, focusAfterExpand]);

  // The wiki is searched on the daemon, a moment after typing stops.
  useEffect(() => {
    setPages([]);
    if (!q || !projectId) return;
    let current = true;
    const timer = setTimeout(() => {
      command('searchKnowledge', { projectId, query: q, limit: 10 })
        .then((r) => {
          if (!current) return;
          const seen = new Set<string>();
          setPages(
            r.result.results
              .filter((hit) => !seen.has(hit.pageId) && seen.add(hit.pageId))
              .slice(0, 5),
          );
        })
        .catch(() => current && setPages([]));
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q, projectId]);

  const collections = state?.knowledgeCollections ?? [];
  const results: Result[] = [
    ...matchTickets(state?.tickets ?? [], q).map((t) => ({
      key: `t${t.id}`,
      group: 'Tickets' as const,
      title: t.title,
      meta: `CVY-${t.id}`,
      open: () => openTicket(t.id),
    })),
    ...matchTitles(state?.conversations ?? [], q).map((c) => ({
      key: `c${c.id}`,
      group: 'Chats' as const,
      title: c.title,
      open: () => openChat(c.id),
    })),
    ...pages.map((p) => ({
      key: `w${p.pageId}`,
      group: 'Wiki' as const,
      title: p.title,
      meta: collections.find((c) => c.id === p.collectionId)?.name,
      open: () => {
        window.location.hash = wikiHref({
          projectId,
          collectionId: p.collectionId,
          pageId: p.pageId,
        });
      },
    })),
  ];
  const showing = open && !!q;
  const selected = Math.min(active, results.length - 1);

  useLayoutEffect(() => {
    if (!showing) return;
    const place = () => {
      const box = input.current?.parentElement?.getBoundingClientRect();
      if (box) setPosition({ left: box.left, top: box.bottom + 4 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [showing]);

  function choose(result?: Result) {
    if (!result) return;
    result.open();
    setQuery('');
    setOpen(false);
    input.current?.blur();
  }

  if (collapsed)
    return (
      <button
        className="sidebar-search-icon"
        title="Search"
        aria-label="Search"
        onClick={() => {
          setFocusAfterExpand(true);
          expand();
        }}
      >
        <Search size={17} />
      </button>
    );

  return (
    <div className="sidebar-search">
      <label className="sidebar-search-box">
        <Search size={15} aria-hidden />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-label="Search tickets, chats and wiki"
          aria-expanded={showing}
          aria-controls={listId}
          aria-activedescendant={showing && results[selected] ? `${listId}-${selected}` : undefined}
          placeholder="Search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!results.length) return;
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((selected + step + results.length) % results.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(results[selected]);
            } else if (e.key === 'Escape') {
              if (query) setQuery('');
              else input.current?.blur();
            }
          }}
        />
      </label>
      {showing && (
        <div
          className="sidebar-search-results"
          id={listId}
          role="listbox"
          aria-label="Search results"
          style={position}
          onMouseDown={(e) => e.preventDefault()}
        >
          {results.map((result, index) => {
            const [before, match, after] = highlight(result.title, q);
            const Icon =
              result.group === 'Tickets'
                ? SquareMinus
                : result.group === 'Chats'
                  ? MessageSquare
                  : BookOpen;
            return (
              <div key={result.key} role="presentation">
                {result.group !== results[index - 1]?.group && (
                  <div className="sidebar-search-group" role="presentation">
                    {result.group}
                  </div>
                )}
                <div
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === selected}
                  className="sidebar-search-option"
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(result)}
                >
                  <Icon size={15} aria-hidden />
                  <span className="sidebar-search-title">
                    {before}
                    {match && <mark>{match}</mark>}
                    {after}
                  </span>
                  {result.meta && <span className="sidebar-search-meta">{result.meta}</span>}
                </div>
              </div>
            );
          })}
          {!results.length && <p className="sidebar-search-empty">No matches</p>}
        </div>
      )}
    </div>
  );
}
