import { useEffect, useRef } from 'react';
import '../../shared/ui/confirm-dialog.css';

/**
 * "Trust this folder?", asked the first time Code opens a folder it could run with full
 * access, as VS Code asks. Browse only keeps the files read-only with no terminal.
 */
export function TrustDialog({
  folder,
  runnerName,
  trust,
  browse,
}: {
  folder: string;
  runnerName: string;
  trust: () => void;
  browse: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog code-trust"
      aria-labelledby="code-trust-title"
      onCancel={(event) => {
        event.preventDefault();
        browse();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          trust();
        }}
      >
        <h2 id="code-trust-title">Trust this folder?</h2>
        <code>{runnerName ? `${folder} on ${runnerName}` : folder}</code>
        <p>
          The terminal, language servers and previews will run as you, with full access, like VS
          Code. Only trust code you know.
        </p>
        <p className="code-trust-agents">
          Agents are not affected. They stay sandboxed in their own worktrees.
        </p>
        <div className="confirm-dialog-actions">
          <button type="button" className="secondary" onClick={browse}>
            Browse only
          </button>
          <button type="submit" className="primary">
            Trust folder
          </button>
        </div>
      </form>
    </dialog>
  );
}
