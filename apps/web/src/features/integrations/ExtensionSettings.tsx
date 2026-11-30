import { useRef, useState } from 'react';
import { command, type RuntimeState, type RuntimeCommandInputMap } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';

export function ExtensionSettings({ state }: { state: RuntimeState }) {
  const [open, setOpen] = useState(false);
  const [manifest, setManifest] = useState('');
  const [trusted, setTrusted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    setError('');
    addButton.current?.focus();
  }
  const extensions = state.capabilities?.extensions ?? [];
  return (
    <section className="extension-settings" aria-label="Plugins and MCP">
      <header className="integration-heading">
        <strong>Plugins and MCP servers</strong>
        <button
          ref={addButton}
          type="button"
          className="primary"
          onClick={() => {
            setMessage('');
            setOpen(true);
          }}
        >
          Add plugin or MCP server
        </button>
      </header>
      <p>
        Add a plugin or MCP server that’s already set up on a runner, so agents can use it. Convoy
        doesn’t install them for you.
      </p>
      {message && <p role="status">{message}</p>}
      {!extensions.length && <p>None added yet.</p>}
      {extensions.map((extension) => (
        <details className="integration-card" key={`${extension.id}@${extension.revision}`}>
          <summary>
            <strong>{extension.id}</strong> · {extension.kind === 'mcp' ? 'MCP server' : 'Plugin'} ·{' '}
            {countLabel(extension.tools.length, 'tool')}
          </summary>
          <p>
            Version {extension.revision} · Runs with {extension.execution.adapter}
          </p>
          <ul>
            {extension.tools.map((tool) => (
              <li key={tool.id}>
                <strong>{tool.name}</strong> — {tool.description}
              </li>
            ))}
          </ul>
          <details>
            <summary>Manifest</summary>
            <pre>{JSON.stringify(extension, null, 2)}</pre>
          </details>
        </details>
      ))}
      {open && (
        <form
          className="integration-add extension-editor"
          onSubmit={async (event) => {
            event.preventDefault();
            let value: RuntimeCommandInputMap['publishExtension']['manifest'];
            try {
              value = JSON.parse(manifest);
            } catch (caught) {
              setError(`The manifest isn’t valid JSON. ${errorMessage(caught)}`);
              return;
            }
            setBusy(true);
            setError('');
            try {
              await command('publishExtension', {
                organizationId: state.activeContext?.organizationId,
                manifest: value,
                trusted,
              });
              setManifest('');
              setTrusted(false);
              close();
              setMessage('Added. Choose it in an agent profile to let agents use it.');
            } catch (caught) {
              setError(errorMessage(caught));
            } finally {
              setBusy(false);
            }
          }}
        >
          <header className="integration-heading">
            <strong>Add plugin or MCP server</strong>
            <button type="button" className="secondary" disabled={busy} onClick={close}>
              Close
            </button>
          </header>
          <label>
            Manifest JSON
            <textarea
              aria-label="Manifest JSON"
              autoFocus
              value={manifest}
              rows={14}
              required
              onChange={(event) => {
                setManifest(event.target.value);
                setTrusted(false);
              }}
            />
          </label>
          <label className="extension-trust">
            <input
              type="checkbox"
              checked={trusted}
              onChange={(event) => setTrusted(event.target.checked)}
            />
            I’ve read this manifest and trust what it runs.
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy || !trusted}>
            {busy ? 'Adding…' : 'Add'}
          </button>
        </form>
      )}
    </section>
  );
}
