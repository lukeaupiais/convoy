import { useEffect, useState, type ReactNode } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  FileText,
  MoreHorizontal,
  Plus,
  Search,
} from 'lucide-react';
import type { KnowledgeCollection, KnowledgePageSummary } from '../../shared/api/runtime';
import { Menu } from '../../shared/ui/Menu';

/** Where a new page goes: under a page, at the top of a collection, or wherever the wiki puts it. */
export type NewPagePlace = { collectionId?: string; parentId?: string };

/** The project's pages as a tree, grouped by collection like Notion's sidebar sections. */
export function WikiTree({
  collections,
  pages,
  currentPageId,
  currentCollectionId,
  query,
  busy,
  href,
  onQuery,
  onSearch,
  onNew,
  onEdit,
  pageMenu,
  collectionMenu,
  archivedHref,
}: {
  collections: KnowledgeCollection[];
  pages: KnowledgePageSummary[];
  currentPageId?: string;
  currentCollectionId?: string;
  query: string;
  busy: boolean;
  href: (values: { collectionId?: string; pageId?: string }) => string;
  onQuery: (query: string) => void;
  onSearch: () => void;
  onNew: (place: NewPagePlace) => void;
  onEdit: (pageId: string) => void;
  pageMenu: (page: KnowledgePageSummary) => ReactNode;
  collectionMenu: (collection: KnowledgeCollection) => ReactNode;
  archivedHref?: string;
}) {
  const visible = pages.filter((p) => p.state === 'active');
  const ids = new Set(visible.map((p) => p.id));
  // A page whose parent is archived or gone sits at the top of its collection.
  const parentOf = (p: KnowledgePageSummary) =>
    p.parentId && ids.has(p.parentId) ? p.parentId : null;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // Opening a page reveals it: every page above it unfolds.
  useEffect(() => {
    const above: Record<string, boolean> = {};
    for (
      let p = visible.find((x) => x.id === currentPageId);
      p && parentOf(p);
      p = visible.find((x) => x.id === parentOf(p!))
    )
      above[parentOf(p)!] = true;
    if (Object.keys(above).length) setOpen((o) => ({ ...o, ...above }));
  }, [currentPageId, pages]);
  const children = (collectionId: string, parentId: string | null) => {
    const order = collections.find((c) => c.id === collectionId)?.pageOrder ?? [];
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : Infinity);
    return visible
      .filter((p) => p.collectionId === collectionId && parentOf(p) === parentId)
      .sort((a, b) => rank(a.id) - rank(b.id) || a.title.localeCompare(b.title));
  };
  const row = (p: KnowledgePageSummary, depth: number): ReactNode => {
    const below = children(p.collectionId, p.id);
    const expanded = !!open[p.id];
    const label = (
      <>
        <FileText size={15} aria-hidden="true" />
        <span>{p.title || 'Untitled'}</span>
      </>
    );
    return (
      <li key={p.id}>
        <div
          className={`wiki-tree-row${p.publishedVersion ? '' : ' is-draft'}`}
          style={{ paddingLeft: 4 + depth * 16 }}
        >
          {below.length ? (
            <button
              className="wiki-tree-twisty"
              aria-label={`${expanded ? 'Collapse' : 'Expand'} ${p.title}`}
              aria-expanded={expanded}
              onClick={() => setOpen((o) => ({ ...o, [p.id]: !expanded }))}
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="wiki-tree-twisty" />
          )}
          {p.publishedVersion ? (
            <a
              href={href({ pageId: p.id })}
              aria-current={p.id === currentPageId ? 'page' : undefined}
            >
              {label}
            </a>
          ) : (
            <button className="wiki-tree-link" onClick={() => onEdit(p.id)}>
              {label}
              <small>Draft</small>
            </button>
          )}
          <span className="wiki-tree-actions">
            <button
              aria-label={`Add a page under ${p.title}`}
              title="Add subpage"
              disabled={busy}
              onClick={() => onNew({ parentId: p.id })}
            >
              <Plus size={14} />
            </button>
            {pageMenu(p)}
          </span>
        </div>
        {expanded && below.length > 0 && <ul>{below.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <>
      <form
        className="wiki-tree-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch();
        }}
      >
        <Search size={14} aria-hidden="true" />
        <input
          aria-label="Search wiki"
          placeholder="Search wiki"
          required
          maxLength={300}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      </form>
      {collections.map((c) => (
        <section key={c.id} className="wiki-tree-group" aria-label={c.name}>
          <div className="wiki-tree-row wiki-tree-heading">
            <a
              href={href({ collectionId: c.id })}
              aria-current={!currentPageId && currentCollectionId === c.id ? 'page' : undefined}
            >
              {c.name}
            </a>
            <span className="wiki-tree-actions">
              <button
                aria-label={`New page in ${c.name}`}
                title="New page"
                disabled={busy}
                onClick={() => onNew({ collectionId: c.id })}
              >
                <Plus size={14} />
              </button>
              {collectionMenu(c)}
            </span>
          </div>
          <ul>{children(c.id, null).map((p) => row(p, 0))}</ul>
        </section>
      ))}
      {archivedHref && (
        <a className="wiki-tree-archived" href={archivedHref}>
          <Archive size={14} aria-hidden="true" />
          Archived
        </a>
      )}
    </>
  );
}

/** The ⋯ trigger every tree row shares. */
export function TreeMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Menu
      label={label}
      className="wiki-tree-menu"
      trigger={<MoreHorizontal size={14} aria-hidden="true" />}
    >
      {children}
    </Menu>
  );
}
