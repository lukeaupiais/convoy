import { useEffect, useRef, useState } from 'react';
import { BookOpen, FileText } from 'lucide-react';
import type { KnowledgeCollection, KnowledgePageSummary } from '../../shared/api/runtime';

/** Where a page can go: under another page, or to the top of a collection. */
export type MoveTarget = { parentId: string | null; collectionId: string };

/** Notion's "Move to": a filter box over every collection and page the page can move under. */
export function WikiMoveDialog({
  page,
  collections,
  pages,
  onMove,
  onClose,
}: {
  page: KnowledgePageSummary;
  collections: KnowledgeCollection[];
  pages: KnowledgePageSummary[];
  onMove: (target: MoveTarget) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  // A page can't move under itself or under one of its own subpages.
  const below = new Set([page.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of pages)
      if (p.parentId && below.has(p.parentId) && !below.has(p.id)) {
        below.add(p.id);
        grew = true;
      }
  }
  const match = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const targets = [
    ...collections
      .filter((c) => match(c.name))
      .map((c) => ({
        key: c.id,
        label: c.name,
        page: false,
        place: '',
        current: page.collectionId === c.id && !page.parentId,
        target: { parentId: null, collectionId: c.id },
      })),
    ...pages
      .filter((p) => p.state === 'active' && !below.has(p.id) && match(p.title))
      .map((p) => ({
        key: p.id,
        label: p.title,
        page: true,
        place: collections.length > 1 ? collections.find((c) => c.id === p.collectionId)?.name : '',
        current: page.parentId === p.id,
        target: { parentId: p.id, collectionId: p.collectionId },
      })),
  ];
  return (
    <dialog
      ref={dialog}
      className="wiki-move"
      aria-label={`Move ${page.title}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
    >
      <input
        autoFocus
        aria-label="Move to"
        placeholder={`Move ${page.title} to…`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div role="list">
        {targets.map((t) => (
          <button key={t.key} role="listitem" disabled={t.current} onClick={() => onMove(t.target)}>
            {t.page ? (
              <FileText size={15} aria-hidden="true" />
            ) : (
              <BookOpen size={15} aria-hidden="true" />
            )}
            <span>{t.label}</span>
            {t.current ? <small>Current</small> : t.place && <em>{t.place}</em>}
          </button>
        ))}
        {!targets.length && <p>No matches.</p>}
      </div>
    </dialog>
  );
}
