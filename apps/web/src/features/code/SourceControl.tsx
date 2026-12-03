import { ArrowUp, Check, CloudUpload } from 'lucide-react';
import { useState } from 'react';
import type { BranchSync } from '../../shared/api/runtime';
import type { Change } from './changes';
import { FileIcon } from './FileIcon';
import type { IconFor } from './file-icons';

/**
 * VS Code's Source control view: the changed files, a message box and Commit, then
 * Publish branch or Push once there are commits the remote doesn't have.
 */
export function SourceControl({
  changes,
  sync,
  active,
  reveal,
  commit,
  push,
  icons,
}: {
  changes: Change[];
  sync?: BranchSync;
  active?: string;
  reveal: (path: string) => void;
  /** Resolves once committed; the message box empties only then. */
  commit: (message: string) => Promise<boolean>;
  push: () => Promise<void>;
  icons?: IconFor;
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'commit' | 'push'>();
  const ahead = sync?.ahead ?? 0;
  if (changes.length === 0 && ahead === 0) return null;

  async function submit() {
    if (busy || !message.trim()) return;
    setBusy('commit');
    if (await commit(message)) setMessage('');
    setBusy(undefined);
  }
  async function send() {
    if (busy) return;
    setBusy('push');
    await push();
    setBusy(undefined);
  }
  return (
    <section className="code-changes" aria-label="Source control">
      <h2>Source control {changes.length > 0 && <span>{changes.length}</span>}</h2>
      {changes.length > 0 ? (
        <form
          className="code-commit"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <textarea
            aria-label="Commit message"
            placeholder="Message (Ctrl+Enter to commit)"
            rows={2}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <button className="primary" disabled={!message.trim() || !!busy}>
            <Check size={14} aria-hidden="true" />
            {busy === 'commit' ? 'Committing…' : 'Commit'}
          </button>
        </form>
      ) : (
        <div className="code-commit">
          <button className="primary" disabled={!!busy} onClick={() => void send()}>
            {sync?.upstream ? (
              <ArrowUp size={14} aria-hidden="true" />
            ) : (
              <CloudUpload size={14} aria-hidden="true" />
            )}
            {busy === 'push'
              ? sync?.upstream
                ? 'Pushing…'
                : 'Publishing…'
              : sync?.upstream
                ? `Push ${ahead} ${ahead === 1 ? 'commit' : 'commits'}`
                : 'Publish branch'}
          </button>
        </div>
      )}
      <ul>
        {changes.map((change) => (
          <li key={change.path}>
            <button
              title={change.path}
              disabled={change.letter === 'D'}
              aria-current={change.path === active}
              onClick={() => reveal(change.path)}
            >
              <FileIcon icons={icons} name={change.path.split('/').at(-1)!} />
              <span className="code-change-name">{change.path.split('/').at(-1)}</span>
              <span className="code-change-folder">
                {change.path.split('/').slice(0, -1).join('/')}
              </span>
              <span className={`code-letter is-${change.letter}`}>{change.letter}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
