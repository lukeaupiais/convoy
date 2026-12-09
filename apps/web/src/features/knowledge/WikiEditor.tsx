import { useEffect, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { command, type KnowledgePage, type KnowledgePageSummary } from '../../shared/api/runtime';
import { WikiWriter } from './WikiWriter';
import { errorMessage } from '../../shared/lib/error';
import { ListInput } from '../../shared/ui/ListInput';
import type { NewPagePlace } from './WikiTree';

/** The language code a page has until someone names one. */
export const unspecifiedLanguage = 'und';

export function WikiEditor({
  initial,
  place,
  projectId,
  pages,
  onSaved,
  onClose,
}: {
  initial: KnowledgePage | null;
  /** Where a new page goes. Without a collection or parent, the wiki picks its first collection. */
  place: NewPagePlace;
  projectId: string;
  pages: KnowledgePageSummary[];
  onSaved: (page: KnowledgePage, published: boolean) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState(initial);
  const [draft, setDraft] = useState(
    initial?.draft ?? {
      title: '',
      body: '',
      aliases: [],
      language: unspecifiedLanguage,
      applicability: '',
    },
  );
  const [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState('');
  const editor = useRef<EditorView | null>(null);
  // The draft as it stood when editing began, so Discard can put it back.
  const opened = useRef(draft);
  const saved = useRef(JSON.stringify(draft));
  const current = useRef({ draft, page });
  current.current = { draft, page };
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const dirty = JSON.stringify(draft) !== saved.current;
  const edited = JSON.stringify(draft) !== JSON.stringify(opened.current);

  /** Saves the latest draft, one save at a time, so each uses the revision the last returned. */
  function persist(): Promise<KnowledgePage | null> {
    const next = queue.current.then(async () => {
      const { draft: d, page: p } = current.current;
      const text = JSON.stringify(d);
      if (p && text === saved.current) return p;
      if (!d.title.trim()) return p;
      setSaving(true);
      try {
        const result = (
          await command('saveKnowledgeDraft', {
            ...(p ? { pageId: p.id } : { projectId, ...place }),
            expectedRevision: p?.revision ?? 0,
            ...d,
          })
        ).result;
        saved.current = text;
        current.current = { draft: current.current.draft, page: result };
        setPage(result);
        // A new page shows up in the tree once it first saves.
        if (!p) onSaved(result, false);
        return result;
      } finally {
        setSaving(false);
      }
    });
    queue.current = next.catch(() => undefined);
    return next;
  }
  useEffect(() => {
    if (!dirty || !draft.title.trim()) return;
    const timer = setTimeout(() => {
      persist().catch((e) => setError(errorMessage(e)));
    }, 800);
    return () => clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    // Leaving for another page keeps the draft: save what is left and go.
    const leave = () => {
      if (dirty) persist().catch(() => undefined);
    };
    window.addEventListener('beforeunload', before);
    window.addEventListener('convoy-wiki-leave', leave);
    return () => {
      window.removeEventListener('beforeunload', before);
      window.removeEventListener('convoy-wiki-leave', leave);
    };
  }, [dirty]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const publish = () =>
    run(async () => {
      const p = await persist();
      if (!p) return;
      const result = (
        await command('publishKnowledgePage', { pageId: p.id, expectedRevision: p.revision })
      ).result;
      setPage(result);
      onSaved(result, true);
    });
  const close = () =>
    run(async () => {
      await persist();
      onClose();
    });
  /** Puts the draft back as it was when editing began; a page that was new is archived. */
  const discard = () =>
    run(async () => {
      if (!window.confirm('Discard the changes you made?')) return;
      const p = await queue.current.then(() => current.current.page);
      if (p && !initial)
        await command('setKnowledgePageState', {
          pageId: p.id,
          expectedRevision: p.revision,
          state: 'archived',
        });
      else if (p && saved.current !== JSON.stringify(opened.current))
        await command('saveKnowledgeDraft', {
          pageId: p.id,
          expectedRevision: p.revision,
          ...opened.current,
        });
      saved.current = JSON.stringify(current.current.draft);
      if (p && !initial) onSaved(p, false);
      onClose();
    });
  const linkable = pages.filter((p) => p.state === 'active' && p.publishedVersion);
  return (
    <section className="wiki-editor" aria-label="Page editor">
      <header className="wiki-editbar">
        <span role="status">
          {page ? 'Editing' : 'New page'}
          {saving ? ' · saving…' : dirty ? '' : page ? ' · draft saved' : ''}
        </span>
        {edited && (
          <button className="quiet" disabled={busy} onClick={() => void discard()}>
            Discard
          </button>
        )}
        <button className="quiet" disabled={busy} onClick={() => void close()}>
          Close
        </button>
        <button
          className="primary"
          disabled={busy || !draft.title.trim() || !draft.body.trim()}
          onClick={() => void publish()}
        >
          Publish
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {page?.state === 'archived' && (
        <p className="wiki-notice">
          This page is archived.{' '}
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const p = (
                  await command('setKnowledgePageState', {
                    pageId: page.id,
                    expectedRevision: page.revision,
                    state: 'active',
                  })
                ).result;
                setPage(p);
                onSaved(p, false);
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Restore page
          </button>
        </p>
      )}
      <textarea
        className="wiki-title-input"
        aria-label="Title"
        placeholder="Untitled"
        rows={1}
        maxLength={200}
        autoFocus={!page}
        value={draft.title}
        onChange={(e) => setDraft({ ...draft, title: e.target.value.replace(/\n/g, ' ') })}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          editor.current?.focus();
        }}
      />
      <WikiWriter
        value={draft.body}
        onChange={(body) => setDraft((d) => ({ ...d, body }))}
        onView={(v) => (editor.current = v)}
        linkTargets={linkable}
      />
      <details className="wiki-metadata">
        <summary>Page details</summary>
        <label>
          Aliases
          <ListInput
            value={draft.aliases}
            onChange={(aliases) => setDraft({ ...draft, aliases })}
            placeholder="Other names, separated by commas"
          />
        </label>
        <label>
          Language
          <input
            maxLength={30}
            placeholder="Not specified"
            value={draft.language === unspecifiedLanguage ? '' : draft.language}
            onChange={(e) =>
              setDraft({
                ...draft,
                // Keep spaces as typed ("Brazilian Portuguese"); a blank field means none.
                language: e.target.value.trim() ? e.target.value : unspecifiedLanguage,
              })
            }
          />
        </label>
        <label>
          Applies to
          <input
            maxLength={1000}
            value={draft.applicability}
            onChange={(e) => setDraft({ ...draft, applicability: e.target.value })}
          />
        </label>
      </details>
    </section>
  );
}
