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
    [error, setError] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const editor = useRef<EditorView | null>(null);
  const saved = useRef(JSON.stringify(draft));
  const dirty = JSON.stringify(draft) !== saved.current;
  const canLeave = () => {
    if (JSON.stringify(draft) === saved.current) return true;
    if (!window.confirm('Discard unsaved changes?')) return false;
    saved.current = JSON.stringify(draft);
    return true;
  };
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    const leave = (e: Event) => {
      if (!canLeave()) e.preventDefault();
    };
    window.addEventListener('beforeunload', before);
    window.addEventListener('convoy-wiki-leave', leave);
    return () => {
      window.removeEventListener('beforeunload', before);
      window.removeEventListener('convoy-wiki-leave', leave);
    };
  }, [dirty]);
  async function save(publish: boolean) {
    setBusy(true);
    setError('');
    try {
      let result = page;
      if (!result || dirty)
        result = (
          await command('saveKnowledgeDraft', {
            ...(result ? { pageId: result.id } : { projectId, ...place }),
            expectedRevision: result?.revision ?? 0,
            ...draft,
          })
        ).result;
      saved.current = JSON.stringify(draft);
      setPage(result);
      if (publish) {
        result = (
          await command('publishKnowledgePage', {
            pageId: result.id,
            expectedRevision: result.revision,
          })
        ).result;
        setPage(result);
      }
      onSaved(result, publish);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const linkable = pages.filter(
    (p) =>
      p.state === 'active' &&
      p.publishedVersion &&
      p.title.toLowerCase().includes(linkQuery.trim().toLowerCase()),
  );
  function insertLink(p: KnowledgePageSummary) {
    const view = editor.current;
    const link = `[${p.title.replace(/([\\\[\]])/g, '\\$1')}](wiki:${p.id})`;
    setLinkQuery('');
    if (!view) return setDraft({ ...draft, body: draft.body + link });
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: link },
      selection: { anchor: from + link.length },
    });
    view.focus();
  }
  return (
    <section className="wiki-editor" aria-label="Page editor">
      <header className="wiki-editbar">
        <span role="status">
          {page ? 'Editing' : 'New page'}
          {dirty ? ' · unsaved changes' : page ? ' · draft saved' : ''}
        </span>
        <button
          className="quiet"
          disabled={busy}
          onClick={() => {
            if (canLeave()) onClose();
          }}
        >
          {dirty ? 'Discard' : 'Close'}
        </button>
        <button
          className="quiet"
          disabled={busy || !draft.title.trim() || (!dirty && !!page)}
          onClick={() => void save(false)}
        >
          Save draft
        </button>
        <button
          className="primary"
          disabled={busy || !draft.title.trim() || !draft.body.trim()}
          onClick={() => void save(true)}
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
      />
      <details className="wiki-link-picker">
        <summary>Link a page</summary>
        <input
          aria-label="Find page to link"
          placeholder="Find a page…"
          value={linkQuery}
          onChange={(e) => setLinkQuery(e.target.value)}
        />
        <div className="wiki-link-options">
          {linkable.map((p) => (
            <button key={p.id} onClick={() => insertLink(p)}>
              {p.title}
            </button>
          ))}
          {!linkable.length && (
            <p className="muted">
              {linkQuery.trim() ? 'No published pages match.' : 'No published pages yet.'}
            </p>
          )}
        </div>
      </details>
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
