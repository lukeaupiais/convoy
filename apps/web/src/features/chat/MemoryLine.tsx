import { useState } from 'react';
import { Brain } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import type { SessionEvent } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

/**
 * What an agent did with memory, in the transcript: "Used memory", "Remembered" with Undo, or a
 * change it suggested for a person to keep.
 */
export function MemoryLine({ event }: { event: SessionEvent }) {
  const [undone, setUndone] = useState(false);
  const [error, setError] = useState('');
  const where = `${event.scopeLabel ?? 'Memory'} › ${event.title ?? 'a document'}`;
  // A new document undoes by deleting it; an edit by restoring the version before it.
  const canUndo =
    event.type === 'memory_changed' && event.documentId && event.op !== 'delete' && !undone;
  async function undo() {
    setError('');
    try {
      if (event.op === 'create') await command('deleteMemory', { id: event.documentId! });
      else await command('restoreMemory', { id: event.documentId!, revision: event.revision! - 1 });
      setUndone(true);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  const text =
    event.type === 'memory_used'
      ? `Used memory: ${where}`
      : event.type === 'memory_suggested'
        ? `Suggested a change to ${where}${event.summary ? `: ${event.summary}` : ''}`
        : undone
          ? `Undid: ${event.summary ?? where}`
          : event.op === 'delete'
            ? `Forgot ${where}`
            : `Remembered${event.summary ? ` ${event.summary}` : ''} in ${where}`;
  return (
    <p className="chat-access-change chat-memory-line" role="status">
      <Brain size={14} aria-hidden="true" />
      <span>{text}</span>
      {event.documentId && event.op !== 'delete' && !undone && (
        <a
          className="link-button"
          href={`#/settings/memory?doc=${encodeURIComponent(event.documentId)}`}
        >
          {event.type === 'memory_suggested' ? 'Review' : 'View'}
        </a>
      )}
      {event.type === 'memory_suggested' && !event.documentId && (
        <a className="link-button" href="#/settings/memory">
          Review
        </a>
      )}
      {canUndo && (
        <button type="button" className="link-button" onClick={() => void undo()}>
          Undo
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </p>
  );
}
