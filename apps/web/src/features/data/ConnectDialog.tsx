import { useEffect, useRef, useState } from 'react';
import type { FoundDatabase, ProjectDatabase } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

/** A database Connect offers: one the repository points at, or a project secret holding a URL. */
type Option = FoundDatabase | { source: 'secret'; name: string; label: string };

const where = (option: Option) =>
  option.source === 'env'
    ? `${option.key} in ${option.file}`
    : option.source === 'sqlite'
      ? 'SQLite file'
      : 'Project secret';
const address = (option: Option) =>
  option.source === 'env' ? option.display : option.source === 'sqlite' ? option.path : '';

/**
 * Connect a database: the ones the repository points at, project secrets that look like
 * database URLs, or a pasted URL (kept as a project secret). Read only unless turned off.
 */
export function ConnectDialog({
  find,
  secrets,
  current,
  connect,
  close,
}: {
  find: () => Promise<FoundDatabase[]>;
  /** Names of the project's secrets; those that look like database URLs are offered. */
  secrets: string[];
  current?: ProjectDatabase;
  connect: (database: ProjectDatabase | { url: string; readOnly: boolean }) => Promise<void>;
  close?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [found, setFound] = useState<FoundDatabase[]>();
  const [chosen, setChosen] = useState(0);
  const [url, setUrl] = useState('');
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
  const options: Option[] = [
    ...(found ?? []),
    ...secrets
      .filter((name) => /URL|DATABASE|DB/i.test(name))
      .map((name) => ({ source: 'secret' as const, name, label: name })),
  ];
  async function submit() {
    const pick = options[chosen];
    if (!url.trim() && !pick) return;
    setBusy(true);
    setError('');
    try {
      await connect(url.trim() ? { url: url.trim(), readOnly } : { ...pick, readOnly });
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
        ) : options.length ? (
          <>
            <p className="data-connect-note">Choose a database:</p>
            <div role="radiogroup" aria-label="Database">
              {options.map((value, index) => (
                <label key={index} className="data-connect-option">
                  <input
                    type="radio"
                    name="database"
                    checked={!url.trim() && chosen === index}
                    onChange={() => {
                      setChosen(index);
                      setUrl('');
                    }}
                  />
                  <span>
                    <strong>{value.label}</strong>
                    {address(value) && <code>{address(value)}</code>}
                  </span>
                  <small>{where(value)}</small>
                </label>
              ))}
            </div>
          </>
        ) : error ? null : (
          <p className="data-connect-note">
            Nothing found in the repository. Data looks for a Postgres URL in .env files, such as
            DATABASE_URL, and for SQLite files.
          </p>
        )}
        <label className="data-connect-url">
          Or paste a connection URL
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="postgres://user:password@host:5432/database"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <small>Kept as the project secret DATABASE_URL, which agents can use too.</small>
        </label>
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
          <button
            type="submit"
            className="primary"
            disabled={busy || (!url.trim() && !options.length)}
          >
            Connect
          </button>
        </div>
      </form>
    </dialog>
  );
}
