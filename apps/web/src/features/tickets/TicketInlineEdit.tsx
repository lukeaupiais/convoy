import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { useEditingPresence } from '../../shared/api/presence';
import type { Ticket } from '../../shared/api/runtime';
import { WorkflowArtifactContent as MarkdownDocument } from '../workflows';
import { inlineTextPatch, type InlineTextField, type InlineTextPatch } from './ticket-inline-edit';

type Save = (patch: InlineTextPatch) => Promise<boolean>;

function useInlineDraft(ticket: Ticket, field: InlineTextField, save: Save) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  // The editor replaces its button, so when editing ends focus goes back to the button
  // (or to the one that replaces it, such as Edit description after Add description).
  const trigger = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) wasEditing.current = true;
    else if (wasEditing.current) {
      wasEditing.current = false;
      if (document.activeElement === document.body) trigger.current?.focus();
    }
  }, [editing]);
  useEffect(() => setDraft(null), [ticket.id]);
  async function commit() {
    if (draft === null || inFlight.current) return;
    const patch = inlineTextPatch(field, ticket[field], draft);
    if (!patch) return setDraft(null);
    inFlight.current = true;
    setSaving(true);
    if (await save(patch)) setDraft(null);
    inFlight.current = false;
    setSaving(false);
  }
  const cancel = (event: KeyboardEvent) => {
    // Keep Escape from also closing the ticket.
    event.preventDefault();
    event.stopPropagation();
    setDraft(null);
  };
  return { draft, setDraft, saving, commit, cancel, trigger };
}

export function InlineTicketTitle({
  ticket,
  editable,
  save,
}: {
  ticket: Ticket;
  editable: boolean;
  save: Save;
}) {
  const { draft, setDraft, saving, commit, cancel, trigger } = useInlineDraft(
    ticket,
    'title',
    save,
  );
  return (
    <h1 id={`ticket-title-${ticket.id}`}>
      {draft !== null ? (
        <textarea
          className="ticket-inline-title-input"
          aria-label="Title"
          rows={1}
          autoFocus
          value={draft}
          disabled={saving}
          onFocus={(event) => event.currentTarget.setSelectionRange(draft.length, draft.length)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') cancel(event);
            if (event.key === 'Enter') {
              event.preventDefault();
              void commit();
            }
          }}
        />
      ) : editable ? (
        <button
          ref={trigger}
          type="button"
          className="ticket-inline-title"
          title="Edit title"
          onClick={() => setDraft(ticket.title)}
        >
          {ticket.title}
        </button>
      ) : (
        ticket.title
      )}
    </h1>
  );
}

export function InlineTicketDescription({
  ticket,
  editable,
  save,
  children,
}: {
  ticket: Ticket;
  editable: boolean;
  save: Save;
  children: ReactNode;
}) {
  const { draft, setDraft, saving, commit, cancel, trigger } = useInlineDraft(
    ticket,
    'description',
    save,
  );
  const [preview, setPreview] = useState(false);
  useEditingPresence(draft !== null, 'description');
  const open = () => {
    setPreview(false);
    setDraft(ticket.description);
  };
  if (draft !== null)
    return (
      <div className="ticket-description-editor ticket-inline-description-editor">
        <div>
          <button
            type="button"
            className={!preview ? 'selected' : ''}
            aria-pressed={!preview}
            onClick={() => setPreview(false)}
          >
            Write
          </button>
          <button
            type="button"
            className={preview ? 'selected' : ''}
            aria-pressed={preview}
            onClick={() => setPreview(true)}
          >
            Preview
          </button>
        </div>
        {preview ? (
          <MarkdownDocument text={draft} />
        ) : (
          <textarea
            aria-label="Description"
            autoFocus
            value={draft}
            disabled={saving}
            onFocus={(event) => event.currentTarget.setSelectionRange(draft.length, draft.length)}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') cancel(event);
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void commit();
              }
            }}
          />
        )}
        <div className="ticket-inline-actions">
          <button type="button" className="secondary" onClick={() => setDraft(null)}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={saving} onClick={() => void commit()}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    );
  if (!ticket.description)
    return editable ? (
      <button
        ref={trigger}
        type="button"
        className="ticket-text-action ticket-add-description"
        onClick={open}
      >
        Add description
      </button>
    ) : (
      <p className="ticket-empty">No description.</p>
    );
  if (!editable) return <>{children}</>;
  return (
    <div
      className="ticket-inline-description"
      onClick={(event) => {
        // Links, toggles and text selection keep working inside the description.
        if ((event.target as Element).closest('a, button, summary, input, textarea')) return;
        if (window.getSelection()?.toString()) return;
        open();
      }}
    >
      {children}
      <button
        ref={trigger}
        type="button"
        className="ticket-icon-action ticket-inline-edit"
        aria-label="Edit description"
        title="Edit description"
        onClick={open}
      >
        <Pencil size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
