import { useState } from 'react';
import { command, type PluginSource, type RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { Select } from '../../shared/ui/Select';

/** What a person types for a catalog: an https git URL, or an absolute folder on a runner. */
function catalogSource(value: string): PluginSource {
  const location = value.trim();
  return location.startsWith('/')
    ? { kind: 'path', path: location }
    : { kind: 'git', url: location };
}

/** Settings > Plugins > Browse: plugins listed by the catalogs this workspace added. */
export function PluginCatalogs({
  state,
  onInstall,
}: {
  state: RuntimeState;
  onInstall: (source: PluginSource, runnerId: string) => void;
}) {
  const catalogs = state.capabilities?.pluginCatalogs ?? [];
  const installed = new Set((state.capabilities?.plugins ?? []).map((plugin) => plugin.name));
  const policy = state.capabilities?.pluginPolicy ?? { onlyCatalogs: false };
  const [catalogId, setCatalogId] = useState<string>();
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [location, setLocation] = useState('');
  const [runnerId, setRunnerId] = useState(state.runners[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  const current = catalogs.find((catalog) => catalog.id === catalogId);
  const needle = query.trim().toLowerCase();
  const entries = (current ? [current] : catalogs).flatMap((catalog) =>
    catalog.plugins
      .filter((entry) =>
        `${entry.name} ${entry.displayName ?? ''} ${entry.description ?? ''} ${entry.category ?? ''}`
          .toLowerCase()
          .includes(needle),
      )
      .map((entry) => ({ entry, catalog })),
  );
  const total = catalogs.reduce((sum, catalog) => sum + catalog.plugins.length, 0);
  return (
    <div className="plugin-browse">
      <div className="plugin-browse-filters">
        <div role="radiogroup" aria-label="Show catalog">
          <button
            type="button"
            role="radio"
            aria-checked={!current}
            onClick={() => setCatalogId(undefined)}
          >
            All catalogs
          </button>
          {catalogs.map((catalog) => (
            <button
              key={catalog.id}
              type="button"
              role="radio"
              aria-checked={catalog === current}
              onClick={() => setCatalogId(catalog.id)}
            >
              {catalog.displayName ?? catalog.name} · {catalog.plugins.length}
            </button>
          ))}
        </div>
        {total > 0 && (
          <input
            type="search"
            aria-label="Search catalogs"
            placeholder={`Search ${total} plugins`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        <button type="button" className="secondary" onClick={() => setAdding(!adding)}>
          Add catalog
        </button>
      </div>
      {adding && (
        <form
          className="plugin-catalog-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const added = (
                await command('addPluginCatalog', { runnerId, source: catalogSource(location) })
              ).result;
              setCatalogId(added.id);
              setLocation('');
              setAdding(false);
            });
          }}
        >
          <label>
            Catalog
            <input
              required
              value={location}
              placeholder="https://github.com/owner/marketplace or /path/on/runner"
              onChange={(event) => setLocation(event.target.value)}
            />
          </label>
          <label>
            Runner
            <Select required value={runnerId} onChange={(event) => setRunnerId(event.target.value)}>
              {state.runners.map((runner) => (
                <option key={runner.id} value={runner.id}>
                  {runner.name}
                </option>
              ))}
            </Select>
          </label>
          <button type="submit" className="primary" disabled={busy || !runnerId}>
            {busy ? 'Reading…' : 'Add'}
          </button>
        </form>
      )}
      {current && (
        <p className="plugin-note">
          {current.source.kind === 'git' ? current.source.url : current.source.path} · read{' '}
          {new Date(current.refreshedAt).toLocaleString()}{' '}
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() =>
              void run(() => command('refreshPluginCatalog', { catalogId: current.id }))
            }
          >
            Refresh
          </button>{' '}
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (
                  await confirmAction(
                    `Remove the ${current.name} catalog? Installed plugins stay.`,
                    { confirmLabel: 'Remove' },
                  )
                ) {
                  await command('removePluginCatalog', { catalogId: current.id });
                  setCatalogId(undefined);
                }
              })
            }
          >
            Remove
          </button>
        </p>
      )}
      {!catalogs.length && (
        <p className="plugin-note">
          No catalogs yet. Add a Git repository with a Claude Code or Codex marketplace.json, such
          as https://github.com/anthropics/claude-plugins-official.
        </p>
      )}
      {error && (
        <p role="alert" className="plugin-error">
          {error}
        </p>
      )}
      <ul className="plugin-cards">
        {entries.slice(0, 300).map(({ entry, catalog }) => (
          <li key={`${catalog.id}:${entry.name}`}>
            <header>
              <span className="plugin-icon" aria-hidden="true">
                {(entry.displayName ?? entry.name).slice(0, 1).toUpperCase()}
              </span>
              <strong>{entry.displayName ?? entry.name}</strong>
            </header>
            {entry.description && <p>{entry.description}</p>}
            <footer>
              <small>
                {[catalog.displayName ?? catalog.name, entry.category].filter(Boolean).join(' · ')}
              </small>
              {installed.has(entry.name) ? (
                <span className="plugin-installed">Installed</span>
              ) : entry.source ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => onInstall(entry.source!, catalog.runnerId)}
                >
                  Install
                </button>
              ) : (
                <small title={entry.unavailable}>Can’t install: {entry.unavailable}</small>
              )}
            </footer>
          </li>
        ))}
      </ul>
      {catalogs.length > 0 && (
        <label className="plugin-policy">
          <button
            type="button"
            role="switch"
            aria-checked={policy.onlyCatalogs}
            className="plugin-switch"
            disabled={busy}
            onClick={() =>
              void run(() => command('setPluginPolicy', { onlyCatalogs: !policy.onlyCatalogs }))
            }
          />
          Only allow plugins from these catalogs
        </label>
      )}
    </div>
  );
}
