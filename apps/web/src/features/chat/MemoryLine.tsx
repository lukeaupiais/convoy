import { useState } from 'react';
import { Brain } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

/** "Remembered …" in the transcript, with Undo while the memory is still saved. */
export function MemoryLine({
  text,
  forgotten,
  projectId,
  memoryId,
}: {
  text?: string;
  forgotten?: boolean;
  projectId?: string;
  memoryId?: string;
}) {
  const [undone, setUndone] = useState(false);
  const [error, setError] = useState('');
  async function undo() {
    setError('');
    try {
      await command('removeProjectMemory', { projectId: projectId!, id: memoryId! });
      setUndone(true);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  return (
    <p className="chat-access-change chat-memory-line" role="status">
      <Brain size={14} aria-hidden="true" />
      <span>
        {forgotten || undone ? 'Forgot' : 'Remembered'}: {text}
      </span>
      {!forgotten && !undone && projectId && memoryId && (
        <button type="button" className="link-button" onClick={() => void undo()}>
          Undo
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </p>
  );
}
