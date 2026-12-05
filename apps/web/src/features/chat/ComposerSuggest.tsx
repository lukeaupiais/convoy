import { useEffect, useId, useState, type KeyboardEvent, type RefObject } from 'react';
import { BookOpen, File, SquareMinus, Zap } from 'lucide-react';
import { command, type ChatMention, type RuntimeState } from '../../shared/api/runtime';
import { highlight, matchTickets } from '../../shared/lib/search-match';
import { mentionToken, skillToken } from './composer-tokens';

type Item = {
  key: string;
  group: string;
  icon: keyof typeof icons;
  text: string;
  title: string;
  meta?: string;
  /** What a picked @item points at; skills have none. */
  mention?: ChatMention;
};
const icons = { file: File, ticket: SquareMinus, wiki: BookOpen, skill: Zap };

/**
 * The chat composer's menus. @ lists files in the chat's workspace, the project's tickets and
 * its wiki pages; picking one puts @name in the text and remembers what it points at.
 * / at the start of a message lists the chat's skills; the daemon loads the one picked.
 */
export function useComposerSuggest({
  input,
  draft,
  sessionId,
  projectId,
  workspace,
  state,
  skills,
  onPick,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  sessionId: string;
  projectId?: string;
  workspace: boolean;
  state: RuntimeState | null;
  skills: { name: string; description: string }[];
  onPick: (draft: string, mention?: ChatMention & { text: string }) => void;
}) {
  const [caret, setCaret] = useState(0);
  const [closed, setClosed] = useState<number>();
  const [active, setActive] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const [pages, setPages] = useState<{ pageId: string; title: string; version: number }[]>([]);
  const listId = useId();
  const token = mentionToken(draft, caret) ?? skillToken(draft, caret);
  const open = !!token && closed !== token.start;
  const query = open && token.trigger === '@' ? token.query : undefined;
  const skillQuery = open && token.trigger === '/' ? token.query.toLowerCase() : undefined;
  // Escape closes the menu for one @word; the next one opens it again.
  useEffect(() => {
    if (closed !== undefined && token?.start !== closed) setClosed(undefined);
  }, [closed, token?.start]);

  // Files and wiki pages are searched on the daemon, a moment after typing stops.
  useEffect(() => {
    setFiles([]);
    setPages([]);
    if (query === undefined || !query) return;
    let current = true;
    const timer = setTimeout(() => {
      if (workspace)
        command('findFiles', { sessionId, query })
          .then((r) => current && setFiles(r.result.paths.slice(0, 5)))
          .catch(() => {});
      if (projectId)
        command('searchKnowledge', { projectId, query, limit: 10 })
          .then((r) => {
            if (!current) return;
            const seen = new Set<string>();
            setPages(
              r.result.results
                .filter((hit) => !seen.has(hit.pageId) && seen.add(hit.pageId))
                .slice(0, 3),
            );
          })
          .catch(() => {});
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, sessionId, projectId, workspace]);

  const tickets = (state?.tickets ?? []).filter((t) => !projectId || t.projectId === projectId);
  const items: Item[] =
    skillQuery !== undefined
      ? skills
          .filter((k) => k.name.toLowerCase().includes(skillQuery))
          .slice(0, 8)
          .map((k): Item => ({
            key: `s${k.name}`,
            group: 'Skills',
            icon: 'skill',
            title: `/${k.name}`,
            meta: k.description,
            text: `/${k.name}`,
          }))
      : query === undefined
        ? []
        : [
            ...files.map((path): Item => ({
              key: `f${path}`,
              group: 'Files',
              icon: 'file',
              mention: { kind: 'file', id: path, label: path.split('/').pop() ?? path },
              title: path.split('/').pop() ?? path,
              meta: path.split('/').slice(0, -1).join('/'),
              text: `@${path}`,
            })),
            ...(query ? matchTickets(tickets, query) : tickets.slice(-5).reverse()).map(
              (t): Item => ({
                key: `t${t.id}`,
                group: 'Tickets',
                icon: 'ticket',
                mention: { kind: 'ticket', id: String(t.id), label: t.title },
                title: `CVY-${t.id}  ${t.title}`,
                meta: t.status,
                text: `@CVY-${t.id}`,
              }),
            ),
            ...pages.map((p): Item => ({
              key: `w${p.pageId}`,
              group: 'Wiki',
              icon: 'wiki',
              mention: { kind: 'wiki', id: p.pageId, label: p.title, version: p.version },
              title: p.title,
              text: `@${p.title.replace(/\s+/g, '-')}`,
            })),
          ];
  const selected = Math.min(active, items.length - 1);
  const showing = open && items.length > 0;

  function pick(item?: Item) {
    if (!item || !token) return;
    const next = `${draft.slice(0, token.start)}${item.text} ${draft.slice(token.end)}`;
    onPick(next, item.mention && { ...item.mention, text: item.text });
    const at = token.start + item.text.length + 1;
    setActive(0);
    requestAnimationFrame(() => {
      input.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  }

  return {
    /** Call from the textarea's onSelect so the menu follows the caret. */
    track() {
      setCaret(input.current?.selectionStart ?? 0);
    },
    /** Handles the menu's keys; true when the key was used. */
    keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
      if (!showing) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setActive((selected + step + items.length) % items.length);
      } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) pick(items[selected]);
      else if (e.key === 'Escape') setClosed(token!.start);
      else return false;
      e.preventDefault();
      return true;
    },
    inputProps: showing
      ? {
          role: 'combobox' as const,
          'aria-expanded': true,
          'aria-controls': listId,
          'aria-activedescendant': `${listId}-${selected}`,
        }
      : {},
    menu: showing && (
      <div
        className="composer-suggest"
        id={listId}
        role="listbox"
        aria-label={skillQuery === undefined ? 'Mention' : 'Skills'}
      >
        {items.map((item, at) => {
          const Icon = icons[item.icon];
          const [before, hit, after] = highlight(item.title, query ?? skillQuery ?? '');
          return (
            <div key={item.key} role="presentation">
              {item.group !== items[at - 1]?.group && <h6>{item.group}</h6>}
              <div
                id={`${listId}-${at}`}
                role="option"
                aria-selected={at === selected}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(at)}
                onClick={() => pick(item)}
              >
                <Icon size={15} aria-hidden />
                <span>
                  {before}
                  <mark>{hit}</mark>
                  {after}
                </span>
                {item.meta && <small>{item.meta}</small>}
              </div>
            </div>
          );
        })}
      </div>
    ),
  };
}
