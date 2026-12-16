import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Plus, UserRound } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { MemoryDocument, MemoryScope, RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { lineDiff } from '../../shared/lib/proposed-change';
import { Select } from '../../shared/ui/Select';
import { documentsIn, memoryGroups, scopeKey, versionLine } from './memory-tree';
import '../../shared/ui/proposed-change.css';
import './memory.css';

const POLICIES = [
  ['update', 'Update it'],
  ['suggest', 'Suggest changes'],
  ['read', 'Only read it'],
] as const;

/**
 * Settings › Memory: what agents learned, as short documents for you, the workspace, each
 * project and each workflow. Edit in place, see where each change came from, restore an older
 * version, keep or dismiss what agents suggested, and set what agents may do in each scope.
 */
export function MemoryPage({ state, documentId }: { state: RuntimeState; documentId?: string }) {
  const documents = state.memories ?? [];
  const suggestions = state.memorySuggestions ?? [];
  const groups = useMemo(() => memoryGroups(state), [state]);
  const [selected, setSelected] = useState<string | undefined>(documentId ?? documents[0]?.id);
  const [draftScope, setDraftScope] = useState<MemoryScope>();
  // The editor stays mounted while a new memory is saved, so typing carries on.
  const [editorKey, setEditorKey] = useState(selected ?? '');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!documentId) return;
    setSelected(documentId);
    setEditorKey(documentId);
  }, [documentId]);
  const current = documents.find((value) => value.id === selected);
  const scope = current?.scope ?? draftScope;

  async function run(action: Parameters<typeof command>[0], input: object) {
    setError('');
    try {
      return (await command(action, input as never)).result;
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  const pending = (value: MemoryDocument | undefined, at?: MemoryScope) =>
    suggestions.filter((suggestion) =>
      value
        ? suggestion.documentId === value.id
        : at && !suggestion.documentId && scopeKey(suggestion.scope) === scopeKey(at),
    );

  return (
    <div className="memory-page">
      <nav className="memory-tree" aria-label="Memory">
        {groups.map((group) => (
          <div key={group.heading}>
            {group.heading !== 'You' && <h2>{group.heading}</h2>}
            {group.scopes.map(({ scope: at, label }) => (
              <div key={scopeKey(at)} className="memory-scope">
                <div className="memory-scope-head">
                  {at.kind === 'user' && <UserRound size={14} aria-hidden="true" />}
                  <span>{label}</span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`New memory in ${label}`}
                    title="New memory"
                    onClick={() => {
                      setDraftScope(at);
                      setSelected(undefined);
                      setEditorKey(`new-${Date.now()}`);
                    }}
                  >
                    <Plus size={14} />
                  </button>
                </div>
                {documentsIn(documents, at).map((value) => (
                  <button
                    key={value.id}
                    type="button"
                    className="memory-doc-link"
                    aria-current={value.id === selected ? 'page' : undefined}
                    onClick={() => {
                      setDraftScope(undefined);
                      setSelected(value.id);
                      setEditorKey(value.id);
                    }}
                  >
                    <FileText size={14} aria-hidden="true" />
                    <span>{value.title}</span>
                    {pending(value).length > 0 && (
                      <span className="memory-dot" aria-label="Has a suggestion" />
                    )}
                  </button>
                ))}
                {pending(undefined, at).map((suggestion) => (
                  <Suggestion key={suggestion.id} suggestion={suggestion} run={run} />
                ))}
              </div>
            ))}
          </div>
        ))}
      </nav>
      <section className="memory-doc">
        {error && <p role="alert">{error}</p>}
        {current || draftScope ? (
          <MemoryEditor
            key={editorKey}
            document={current}
            scope={scope!}
            onCreated={(id) => setSelected(id)}
            run={run}
          >
            {pending(current).map((suggestion) => (
              <Suggestion
                key={suggestion.id}
                suggestion={suggestion}
                before={current?.body}
                run={run}
              />
            ))}
          </MemoryEditor>
        ) : (
          <p className="memory-empty">
            Nothing remembered yet. Agents save what they learn here when you correct them, answer
            their questions or ask for changes. Use + to write a memory yourself.
          </p>
        )}
      </section>
      {current && scope && (
        <aside className="memory-side">
          <h2>Agents may</h2>
          <Select
            aria-label="What agents may do"
            value={
              state.memoryPolicies?.find((value) => value.id === scopeKey(scope))?.agents ??
              'update'
            }
            onChange={(event) => void run('setMemoryPolicy', { scope, agents: event.target.value })}
          >
            {POLICIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <p className="memory-hint">Applies to everything in {current.scopeLabel}.</p>
          <h2>History</h2>
          <ol className="memory-history">
            {current.versions.map((version, index) => (
              <li key={version.revision}>
                <span>
                  {version.by.kind === 'agent'
                    ? `${version.by.label} changed it`
                    : version.by.label}
                </span>
                <small>
                  {versionLine(version)}
                  {index > 0 && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        className="link-button"
                        onClick={() =>
                          void run('restoreMemory', { id: current.id, revision: version.revision })
                        }
                      >
                        Restore
                      </button>
                    </>
                  )}
                </small>
              </li>
            ))}
          </ol>
        </aside>
      )}
    </div>
  );
}

type Run = (action: Parameters<typeof command>[0], input: object) => Promise<unknown>;

/** The document, edited in place: each field saves as it is left. */
function MemoryEditor({
  document,
  scope,
  onCreated,
  run,
  children,
}: {
  document?: MemoryDocument;
  scope: MemoryScope;
  onCreated: (id: string) => void;
  run: Run;
  children?: React.ReactNode;
}) {
  const [fields, setFields] = useState({
    title: document?.title ?? '',
    useWhen: document?.useWhen ?? '',
    body: document?.body ?? '',
  });
  // What the last save returned, until the live state catches up with it.
  const [saved, setSaved] = useState<MemoryDocument>();
  const latest =
    saved && (!document || (saved.id === document.id && saved.revision > document.revision))
      ? saved
      : document;
  // A change from elsewhere (an agent, another tab) shows unless you are editing.
  const shown = useRef(latest);
  useEffect(() => {
    const before = shown.current;
    shown.current = latest;
    if (!latest || !before || latest.revision === before.revision) return;
    setFields((value) =>
      value.title === before.title && value.useWhen === before.useWhen && value.body === before.body
        ? { title: latest.title, useWhen: latest.useWhen, body: latest.body }
        : value,
    );
  }, [latest]);
  // Saves run one after another, each from the newest revision, so leaving fields quickly is safe.
  const current = useRef({ fields, latest });
  current.current = { fields, latest };
  const queue = useRef(Promise.resolve());
  function save() {
    queue.current = queue.current.then(async () => {
      const { fields: now, latest: base } = current.current;
      const changed =
        !base || now.title !== base.title || now.useWhen !== base.useWhen || now.body !== base.body;
      if (!changed || !now.title.trim() || !now.useWhen.trim()) return;
      const result = (await run(
        'saveMemory',
        base ? { id: base.id, revision: base.revision, ...now } : { scope, ...now },
      )) as MemoryDocument | undefined;
      if (!result) return;
      current.current = { ...current.current, latest: result };
      setSaved(result);
      if (!base) onCreated(result.id);
    });
  }
  const field = (name: keyof typeof fields) => ({
    value: fields[name],
    onChange: (event: { target: { value: string } }) =>
      setFields((value) => ({ ...value, [name]: event.target.value })),
    onBlur: save,
  });
  return (
    <>
      <input
        className="memory-title"
        aria-label="Title"
        placeholder="Untitled memory"
        maxLength={80}
        autoFocus={!document}
        {...field('title')}
      />
      <label className="memory-use">
        <span>Use when</span>
        <input
          placeholder="e.g. filling in a job application"
          maxLength={200}
          {...field('useWhen')}
        />
      </label>
      {children}
      <textarea
        className="memory-body"
        aria-label="What agents should know"
        placeholder="Short notes in Markdown"
        maxLength={8000}
        {...field('body')}
      />
      {latest && (
        <button
          type="button"
          className="link-button memory-delete"
          onClick={() => void run('deleteMemory', { id: latest.id })}
        >
          Delete this memory
        </button>
      )}
    </>
  );
}

function Suggestion({
  suggestion,
  before,
  run,
}: {
  suggestion: NonNullable<RuntimeState['memorySuggestions']>[number];
  before?: string;
  run: Run;
}) {
  const after = suggestion.op === 'delete' ? '' : (suggestion.proposed?.body ?? '');
  return (
    <div className="memory-suggestion" role="group" aria-label="Suggested change">
      <div className="memory-suggestion-head">
        <span>
          <strong>
            {suggestion.op === 'create'
              ? `New: ${suggestion.proposed?.title}`
              : suggestion.op === 'delete'
                ? 'Delete this memory'
                : 'Suggested change'}
          </strong>{' '}
          by {suggestion.by.label}
          {suggestion.source?.label ? ` · from ${suggestion.source.label}` : ''}
        </span>
        <button
          type="button"
          className="secondary"
          onClick={() => void run('dismissMemorySuggestion', { id: suggestion.id })}
        >
          Dismiss
        </button>
        <button
          type="button"
          onClick={() => void run('keepMemorySuggestion', { id: suggestion.id })}
        >
          Keep
        </button>
      </div>
      <pre className="tool-diff">
        {lineDiff(before ?? '', after).map((line, index) => (
          <span key={index} className={`diff-${line.kind}`}>
            {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '} {line.text}
            {'\n'}
          </span>
        ))}
      </pre>
    </div>
  );
}
