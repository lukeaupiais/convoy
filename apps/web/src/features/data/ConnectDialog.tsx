import { useEffect, useRef, useState } from 'react';
import type { FoundDatabase, ProjectDatabase } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

const where = (found: FoundDatabase) =>
  found.source === 'env' ? `${found.key} in ${found.file}` : 'SQLite file';
const address = (found: FoundDatabase) => (found.source === 'env' ? found.display : found.path);

/** Connect a database: the ones the repository points at, read only unless turned off. */
export function ConnectDialog({
  find,
  current,
  connect,
  close,
}: {
  find: () => Promise<FoundDatabase[]>;
  current?: ProjectDatabase;
  connect: (database: ProjectDatabase) => Promise<void>;
  close?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [found, setFound] = useState<FoundDatabase[]>();
  const [chosen, setChosen] = useState(0);
  const [readOnly, setReadOnly] = useState(current?.readOnly ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
    find()
      .then(setFound)
      .catch((caught) => {
        setFound([]);
        setError(errorMessage(caught));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function submit() {
    const pick = found?.[chosen];
    if (!pick) return;
    setBusy(true);
    setError('');
    try {
      await connect({ ...pick, readOnly });
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="data-connect"
      aria-labelledby="data-connect-title"
      onCancel={(event) => {
        event.preventDefault();
        close?.();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id="data-connect-title">Connect a database</h2>
        {!found ? (
          <p className="data-connect-note">Looking in the repository…</p>
        ) : found.length ? (
          <>
            <p className="data-connect-note">Found in the repository:</p>
            <div role="radiogroup" aria-label="Database">
              {found.map((value, index) => (
                <label key={index} className="data-connect-option">
                  <input
                    type="radio"
                    name="database"
                    checked={chosen === index}
                    onChange={() => setChosen(index)}
                  />
                  <span>
                    <strong>{value.label}</strong>
                    <code>{address(value)}</code>
                  </span>
                  <small>{where(value)}</small>
                </label>
              ))}
            </div>
          </>
        ) : error ? null : (
          <p className="data-connect-note">
            No database found. Data looks for a Postgres URL in the repository’s .env files, such as
            DATABASE_URL, and for SQLite files.
          </p>
        )}
        <label className="data-connect-check">
          <input
            type="checkbox"
            checked={readOnly}
            onChange={(event) => setReadOnly(event.target.checked)}
          />
          Read only
        </label>
        {error && (
          <p className="data-error" role="alert">
            {error}
          </p>
        )}
        <div className="data-connect-actions">
          {close && (
            <button type="button" className="secondary" onClick={close}>
              Cancel
            </button>
          )}
          <button type="submit" className="primary" disabled={busy || !found?.length}>
            Connect
          </button>
        </div>
      </form>
    </dialog>
  );
}
