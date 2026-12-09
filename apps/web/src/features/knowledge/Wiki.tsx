import { Fragment, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  PanelLeft,
  X,
  FileText,
  ArrowRight,
  MoreHorizontal,
  Pencil,
} from 'lucide-react';
import {
  command,
  type RuntimeState,
  type KnowledgePage,
  type KnowledgePageSummary,
  type KnowledgeRead,
  type KnowledgeHit,
} from '../../shared/api/runtime';
import { WikiMarkdown } from './WikiMarkdown';
import { WikiEditor, unspecifiedLanguage } from './WikiEditor';
import { usePresence } from '../../shared/api/presence';
import { PresenceStack } from '../../shared/ui/PresenceStack';
import { CollectionSettings } from './CollectionSettings';
import { TreeMenu, WikiTree, type NewPagePlace } from './WikiTree';
import { WikiMoveDialog, type MoveTarget } from './WikiMoveDialog';
import {
  newWikiPageEvent,
  parseWikiLocation,
  wikiHref,
  type WikiLocation,
} from './wiki-navigation';
import { copyText } from '../../shared/lib/browser';
import { Menu } from '../../shared/ui/Menu';
import './wiki.css';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { useTransient } from '../../shared/ui/useTransient';

async function listPages(projectId: string, collectionId?: string, draft = false) {
  const pages: KnowledgePageSummary[] = [];
  for (let offset = 0; ; offset += 100) {
    const r = await command('listKnowledgePages', {
      projectId,
      ...(collectionId ? { collectionId } : {}),
      offset,
      limit: 100,
      ...(draft ? { draft: true } : {}),
    });
    pages.push(...r.result.pages);
    if (!r.result.hasMore) return pages;
    if (pages.length >= 1000)
      throw new Error('This view supports up to 1,000 pages. Use smaller collections.');
  }
}
export function Wiki({ state, projectId }: { state: RuntimeState; projectId?: string }) {
  const collections = (state.knowledgeCollections ?? []).filter((c) => c.projectId === projectId);
  const [route, setRoute] = useState<WikiLocation>(
    () => parseWikiLocation(window.location.hash) ?? {},
  );
  const [reading, setReading] = useState<KnowledgeRead | null>(null),
    [pages, setPages] = useState<KnowledgePageSummary[]>([]);
  const [mode, setMode] = useState<'read' | 'edit' | 'settings' | 'create-collection'>('read');
  const [draft, setDraft] = useState<KnowledgePage | null>(null),
    [place, setPlace] = useState<NewPagePlace>({}),
    [linkPages, setLinkPages] = useState<KnowledgePageSummary[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<KnowledgeHit[] | null>(null),
    [moreHits, setMoreHits] = useState(false),
    [searchLimit, setSearchLimit] = useState(8);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false);
  const [drawer, setDrawer] = useState(false),
    [settingsId, setSettingsId] = useState(''),
    [moving, setMoving] = useState<KnowledgePageSummary | null>(null);
  const [refresh, setRefresh] = useState(0),
    [revision, setRevision] = useState(1);
  const [linkCopied, setLinkCopied] = useTransient<boolean>(3500);
  const generation = useRef(0);
  const drawerToggle = useRef<HTMLButtonElement>(null);
  // Editors and settings replace the page, so focus goes back to whatever opened them.
  const opener = useRef<HTMLElement | null>(null);
  const presencePageId =
    mode === 'edit' ? draft?.id : mode === 'read' ? reading?.pageId : undefined;
  usePresence(
    presencePageId ? { pageId: presencePageId } : null,
    mode === 'edit' ? 'page' : undefined,
  );
  useEffect(() => {
    if (mode !== 'read') return;
    const target = opener.current;
    if (target?.isConnected && document.activeElement === document.body) target.focus();
  }, [mode]);
  // On phones the page list is a drawer; Escape closes it and returns focus to its toggle.
  useEffect(() => {
    if (!drawer) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setDrawer(false);
      drawerToggle.current?.focus();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [drawer]);
  const collectionId =
    reading?.collectionId ??
    route.collectionId ??
    collections.find((c) => c.state === 'active')?.id ??
    '';
  const collection = collections.find((c) => c.id === collectionId);
  const location = { projectId, collectionId, pageId: reading?.pageId, version: route.version };
  const latest = pages.find((p) => p.id === reading?.pageId)?.publishedVersion;
  const href = (values: WikiLocation = {}) => wikiHref({ projectId, collectionId, ...values });
  const navigate = (values: WikiLocation = {}) => {
    window.location.hash = href(values);
  };
  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    const current = generation.current;
    try {
      await work();
    } catch (e) {
      if (current === generation.current) setError(errorMessage(e));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    const changed = () => {
      generation.current++;
      setBusy(false);
      setRoute(parseWikiLocation(window.location.hash) ?? {});
      setHits(null);
      setMode('read');
      setDrawer(false);
      setError('');
    };
    window.addEventListener('convoy-wiki-route', changed);
    return () => {
      generation.current++;
      window.removeEventListener('convoy-wiki-route', changed);
    };
  }, []);
  useEffect(() => {
    let active = true;
    setReading(null);
    setError('');
    if (!route.pageId || (route.projectId && route.projectId !== projectId)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      const first = (
        await command('readKnowledgePage', {
          pageId: route.pageId!,
          projectId,
          version: route.version,
          limit: 12000,
        })
      ).result;
      if (!('content' in first)) throw new Error('Published page unavailable.');
      let content = first.content,
        next = first.nextOffset;
      while (next !== null) {
        const r = (
          await command('readKnowledgePage', {
            pageId: first.pageId,
            version: first.version,
            offset: next,
            limit: 12000,
          })
        ).result;
        if (
          !('content' in r) ||
          r.hash !== first.hash ||
          r.offset !== next ||
          (r.nextOffset !== null && r.nextOffset <= next)
        )
          throw new Error('Page changed while reading. Reload it.');
        content += r.content;
        next = r.nextOffset;
      }
      if (active) {
        setReading({ ...first, content, nextOffset: null });
        setRevision(first.version);
      }
    })()
      .catch((e) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, route.pageId, route.version, refresh]);
  // The tree shows every page, drafts included. People who can only read see published pages.
  useEffect(() => {
    let active = true;
    setPages([]);
    if (projectId)
      void listPages(projectId, undefined, true)
        .catch(() => listPages(projectId))
        .then((p) => {
          if (active) setPages(p);
        })
        .catch((e) => {
          if (active) setError(errorMessage(e));
        });
    return () => {
      active = false;
    };
  }, [projectId, refresh, collections.map((c) => c.revision).join()]);
  useEffect(() => {
    const start = () => void edit();
    window.addEventListener(newWikiPageEvent, start);
    return () => window.removeEventListener(newWikiPageEvent, start);
  });
  useEffect(() => {
    if (!reading) return;
    if (route.section)
      document.getElementById(`wiki-section-${route.section}`)?.scrollIntoView({ block: 'start' });
    else document.getElementById('main-content')?.scrollTo({ top: 0 });
  }, [reading, route.section]);
  async function edit(pageId?: string, where: NewPagePlace = {}) {
    if (!window.dispatchEvent(new Event('convoy-wiki-leave', { cancelable: true }))) return;
    await perform(async () => {
      const current = generation.current;
      const links = await listPages(projectId!);
      const p = pageId
        ? (await command('readKnowledgePage', { pageId, draft: true })).result
        : null;
      if (p && !('draft' in p)) throw new Error('Draft unavailable.');
      if (current !== generation.current) return;
      setDraft(p);
      setPlace(where);
      setLinkPages(links);
      setHits(null);
      setMode('edit');
      setDrawer(false);
    });
  }
  async function search(limit = 8) {
    await perform(async () => {
      const current = generation.current;
      const r = await command('searchKnowledge', {
        projectId: projectId!,
        query,
        limit,
      });
      if (current !== generation.current) return;
      setHits(r.result.results);
      setMoreHits(r.result.hasMore);
      setSearchLimit(limit);
      setMode('read');
      setDrawer(false);
    });
  }
  if (!projectId)
    return (
      <section className="wiki">
        <p>Select a project to open its wiki.</p>
      </section>
    );
  const activeCollections = collections.filter((c) => c.state === 'active');
  const collectionPages = pages.filter(
    (p) => p.collectionId === collectionId && p.publishedVersion && p.state === 'active',
  );
  const archive = (pageId: string) =>
    void perform(async () => {
      if (
        !(await confirmAction(
          'Archive this page? It will no longer be available to readers or agents.',
          { confirmLabel: 'Archive' },
        ))
      )
        return;
      const r = (await command('readKnowledgePage', { pageId, draft: true })).result;
      if ('draft' in r)
        await command('setKnowledgePageState', {
          pageId: r.id,
          expectedRevision: r.revision,
          state: 'archived',
        });
      setRefresh((n) => n + 1);
      if (reading?.pageId === pageId) navigate();
    });
  const move = (page: KnowledgePageSummary, target: MoveTarget) =>
    void perform(async () => {
      setMoving(null);
      await command('moveKnowledgePage', {
        pageId: page.id,
        expectedRevision: page.revision,
        ...target,
      });
      setRefresh((n) => n + 1);
    });
  const copyLink = (values: WikiLocation) =>
    void perform(async () => {
      await copyText(new URL(href(values), window.location.href).href);
      setLinkCopied(true);
    });
  const openSettings = (id: string) => {
    if (!window.dispatchEvent(new Event('convoy-wiki-leave', { cancelable: true }))) return;
    setSettingsId(id);
    setMode('settings');
    setDrawer(false);
  };
  const ancestors = (pageId: string) => {
    const chain: KnowledgePageSummary[] = [];
    let at = pages.find((p) => p.id === pageId);
    while (at?.parentId && chain.length < 50) {
      at = pages.find((p) => p.id === at!.parentId && p.publishedVersion && p.state === 'active');
      if (at) chain.unshift(at);
    }
    return chain;
  };
  const startPages = (collection?.startPageIds ?? [])
    .map((id) => pages.find((p) => p.id === id && p.state === 'active' && p.publishedVersion))
    .filter((p): p is KnowledgePageSummary => !!p);
  return (
    <section
      className="wiki"
      aria-label="Project wiki"
      onFocusCapture={(event) => {
        if (mode === 'read') opener.current = event.target as HTMLElement;
      }}
    >
      <div className="wiki-mobile-bar">
        <button
          ref={drawerToggle}
          className="wiki-mobile-nav"
          aria-label={drawer ? 'Hide wiki pages' : 'Show wiki pages'}
          aria-expanded={drawer}
          onClick={() => setDrawer(!drawer)}
        >
          {drawer ? <X size={18} /> : <PanelLeft size={18} />}
          Pages
        </button>
      </div>
      {linkCopied && (
        <div role="status" className="toast">
          <Check size={16} />
          Link copied.
        </div>
      )}
      {error && (
        <p className="wiki-error" role="alert">
          {error}
        </p>
      )}
      {moving && (
        <WikiMoveDialog
          page={moving}
          collections={activeCollections}
          pages={pages}
          onMove={(target) => move(moving, target)}
          onClose={() => setMoving(null)}
        />
      )}
      <div className="wiki-layout">
        <nav className={`wiki-navigation ${drawer ? 'is-open' : ''}`} aria-label="Wiki pages">
          <WikiTree
            collections={activeCollections}
            pages={pages}
            currentPageId={reading?.pageId}
            currentCollectionId={route.collectionId}
            query={query}
            busy={busy}
            href={href}
            onQuery={setQuery}
            onSearch={() => {
              if (window.dispatchEvent(new Event('convoy-wiki-leave', { cancelable: true })))
                void search();
            }}
            onNew={(where) => void edit(undefined, where)}
            onEdit={(id) => void edit(id)}
            pageMenu={(p) => (
              <TreeMenu label={`Actions for ${p.title}`}>
                {!!p.publishedVersion && (
                  <button onClick={() => copyLink({ pageId: p.id })}>Copy link</button>
                )}
                <button onClick={() => void edit(p.id)}>Edit</button>
                <button onClick={() => setMoving(p)}>Move to…</button>
                <button onClick={() => archive(p.id)}>Archive</button>
              </TreeMenu>
            )}
            collectionMenu={(c) => (
              <TreeMenu label={`Actions for ${c.name}`}>
                <button onClick={() => openSettings(c.id)}>Collection settings</button>
                <button
                  onClick={() => {
                    if (
                      window.dispatchEvent(new Event('convoy-wiki-leave', { cancelable: true }))
                    ) {
                      setMode('create-collection');
                      setDrawer(false);
                    }
                  }}
                >
                  New collection
                </button>
              </TreeMenu>
            )}
            archivedHref={
              pages.some((p) => p.state === 'archived') ||
              collections.some((c) => c.state === 'archived')
                ? wikiHref({ projectId, archived: true })
                : undefined
            }
          />
        </nav>
        <div className="wiki-main" aria-busy={busy || loading}>
          {mode === 'edit' ? (
            <WikiEditor
              key={draft?.id ?? 'new'}
              initial={draft}
              place={place}
              projectId={projectId}
              pages={linkPages}
              onClose={() => setMode('read')}
              onSaved={(p, published) => {
                setRefresh((n) => n + 1);
                if (published) {
                  setMode('read');
                  navigate({ pageId: p.id });
                }
              }}
            />
          ) : mode === 'settings' || mode === 'create-collection' ? (
            <CollectionSettings
              key={mode + settingsId}
              collection={
                mode === 'settings' ? collections.find((c) => c.id === settingsId) : undefined
              }
              pages={mode === 'settings' ? pages.filter((p) => p.collectionId === settingsId) : []}
              projectId={projectId}
              onDone={(id) => {
                setMode('read');
                setRefresh((n) => n + 1);
                if (id) navigate({ collectionId: id });
              }}
            />
          ) : hits !== null ? (
            <section className="wiki-results">
              <header className="wiki-editbar">
                <h1>Search results</h1>
                <button onClick={() => setHits(null)}>Close search</button>
              </header>
              <p className="wiki-muted">
                {hits.length}
                {moreHits ? '+' : ''} matching sections
              </p>
              {hits.map((h) => (
                <a
                  key={`${h.pageId}:${h.startLine}`}
                  href={wikiHref({
                    projectId,
                    collectionId: h.collectionId,
                    pageId: h.pageId,
                    version: h.version,
                    section: h.anchor,
                  })}
                >
                  <h2>{h.title}</h2>
                  <small>
                    {h.heading || 'Introduction'} · Version {h.version}
                  </small>
                  <p>{h.excerpt}</p>
                </a>
              ))}
              {!hits.length && <p>No matches. Try a different term.</p>}
              {moreHits && searchLimit < 20 && (
                <button disabled={busy} onClick={() => void search(20)}>
                  {busy ? 'Loading…' : 'More results'}
                </button>
              )}
              {moreHits && searchLimit === 20 && (
                <p className="wiki-muted">
                  Showing 20 sections. Refine your search for more specific results.
                </p>
              )}
            </section>
          ) : loading ? (
            <p className="wiki-loading" role="status">
              Loading article…
            </p>
          ) : reading ? (
            <div className="wiki-article-layout">
              <article className="wiki-article">
                <div className="wiki-breadcrumb">
                  <a href={href({ collectionId })}>{collection?.name ?? 'Collection'}</a>
                  {ancestors(reading.pageId).map((p) => (
                    <Fragment key={p.id}>
                      <span>/</span>
                      <a href={href({ pageId: p.id })}>{p.title}</a>
                    </Fragment>
                  ))}
                  <span>/</span>
                  <span>{reading.title}</span>
                </div>
                <header className="wiki-article-header">
                  <h1 id="wiki-title">{reading.title}</h1>
                  <div className="wiki-article-meta">
                    <span>
                      Published{' '}
                      {new Date(reading.publishedAt).toLocaleDateString(undefined, {
                        day: 'numeric',
                        month: 'long',
                        year: 'numeric',
                      })}
                    </span>
                    <PresenceStack
                      entries={(state.presence ?? [])
                        .filter((entry) => entry.pageId === reading.pageId)
                        .map((entry) => ({
                          key: entry.userId,
                          name: entry.displayName,
                          doing: entry.editing ? 'Editing' : 'Viewing',
                        }))}
                    />
                    <button
                      className="quiet"
                      disabled={busy}
                      onClick={() => void edit(reading.pageId)}
                    >
                      <Pencil size={14} aria-hidden="true" />
                      Edit
                    </button>
                    <Menu
                      label="Page actions"
                      className="wiki-page-menu"
                      trigger={<MoreHorizontal size={19} aria-hidden="true" />}
                    >
                      <button
                        onClick={() =>
                          copyLink({
                            pageId: reading.pageId,
                            version: route.version,
                            section: route.section,
                          })
                        }
                      >
                        Copy link
                      </button>
                      <label>
                        Revision
                        <input
                          type="number"
                          min={1}
                          max={latest ?? reading.version}
                          value={revision}
                          onChange={(e) => setRevision(Number(e.target.value))}
                        />
                      </label>
                      <button
                        disabled={
                          !Number.isInteger(revision) ||
                          revision < 1 ||
                          revision > (latest ?? reading.version)
                        }
                        onClick={() => navigate({ pageId: reading.pageId, version: revision })}
                      >
                        Read revision
                      </button>
                      {pages.some((p) => p.id === reading.pageId) && (
                        <button
                          onClick={() => setMoving(pages.find((p) => p.id === reading.pageId)!)}
                        >
                          Move to…
                        </button>
                      )}
                      <button disabled={busy} onClick={() => archive(reading.pageId)}>
                        Archive page
                      </button>
                    </Menu>
                  </div>
                </header>
                {!!latest && reading.version < latest && (
                  <p className="wiki-notice">
                    Viewing version {reading.version}.{' '}
                    <a href={href({ pageId: reading.pageId })}>Read the latest version</a>
                  </p>
                )}
                {reading.headings.some((h) => h.heading) && (
                  <details className="wiki-mobile-toc">
                    <summary>On this page</summary>
                    {reading.headings
                      .filter((h) => h.heading)
                      .map((h) => (
                        <a
                          key={h.anchor}
                          href={href({
                            pageId: reading.pageId,
                            version: route.version,
                            section: h.anchor,
                          })}
                        >
                          {h.heading}
                        </a>
                      ))}
                  </details>
                )}
                <WikiMarkdown
                  text={reading.content}
                  location={location}
                  headings={reading.headings}
                />
                {(reading.links.length > 0 || reading.backlinks.length > 0) && (
                  <footer className="wiki-related">
                    {(
                      [
                        ['Related pages', reading.links],
                        ['Referenced by', reading.backlinks],
                      ] as const
                    )
                      .filter(([, refs]) => refs.length > 0)
                      .map(([label, refs]) => (
                        <section key={label}>
                          <h2>{label}</h2>
                          {refs.map((p) => (
                            <a key={p.pageId} href={wikiHref({ projectId, pageId: p.pageId })}>
                              {p.title}
                              <ArrowRight size={14} aria-hidden="true" />
                            </a>
                          ))}
                        </section>
                      ))}
                    {reading.hasMoreBacklinks && <small>Showing the first 20 references.</small>}
                  </footer>
                )}
                <details className="wiki-metadata">
                  <summary>Details</summary>
                  <dl>
                    <dt>Version</dt>
                    <dd>{reading.version}</dd>
                    <dt>Applies to</dt>
                    <dd>{reading.applicability || 'Not specified'}</dd>
                    <dt>Language</dt>
                    <dd>
                      {reading.language === unspecifiedLanguage
                        ? 'Not specified'
                        : reading.language}
                    </dd>
                  </dl>
                </details>
              </article>
              {reading.headings.some((h) => h.heading) && (
                <aside className="wiki-toc" aria-label="On this page">
                  <strong>On this page</strong>
                  {reading.headings
                    .filter((h) => h.heading)
                    .map((h) => (
                      <a
                        key={h.anchor}
                        href={href({
                          pageId: reading.pageId,
                          version: route.version,
                          section: h.anchor,
                        })}
                      >
                        {h.heading}
                      </a>
                    ))}
                </aside>
              )}
            </div>
          ) : route.pageId ? (
            <p className="wiki-loading">
              This page could not be opened. <a href={href()}>Return to overview</a>
            </p>
          ) : route.archived ? (
            <section className="wiki-overview">
              <h1>Archived</h1>
              <div className="wiki-page-list">
                {collections
                  .filter((c) => c.state === 'archived')
                  .map((c) => (
                    <button key={c.id} onClick={() => openSettings(c.id)}>
                      <BookOpen size={18} />
                      <span>{c.name}</span>
                    </button>
                  ))}
                {pages
                  .filter((p) => p.state === 'archived')
                  .map((p) => (
                    <button key={p.id} onClick={() => void edit(p.id)}>
                      <FileText size={18} />
                      <span>{p.title}</span>
                    </button>
                  ))}
              </div>
            </section>
          ) : !collection ? (
            <section className="wiki-overview wiki-empty">
              <h1>No pages yet</h1>
              <p className="wiki-muted">
                Write down how this project works, for your team and its agents.
              </p>
            </section>
          ) : (
            <section className="wiki-overview">
              <h1>{collection.name}</h1>
              {collection.state === 'archived' && (
                <p className="wiki-notice">This collection is archived.</p>
              )}
              {collection.description && (
                <p className="wiki-introduction">{collection.description}</p>
              )}
              {startPages.length > 0 && (
                <>
                  <h2>Start here</h2>
                  <div className="wiki-cards">
                    {startPages.map((p) => (
                      <a key={p.id} href={href({ pageId: p.id })}>
                        <BookOpen size={20} />
                        <strong>{p.title}</strong>
                        <ArrowRight size={17} aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                </>
              )}
              <h2>All pages</h2>
              <div className="wiki-page-list">
                {collectionPages.map((p) => (
                  <a key={p.id} href={href({ pageId: p.id })}>
                    <FileText size={18} />
                    <span>{p.title}</span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </a>
                ))}
              </div>
              {!collectionPages.length && <p className="wiki-muted">No published pages yet.</p>}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
