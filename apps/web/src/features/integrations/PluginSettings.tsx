import { useEffect, useRef, useState } from 'react';
import {
  command,
  type InstalledPlugin,
  type PluginContents,
  type PluginSignIn,
  type PluginSource,
  type RuntimeState,
} from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { countLabel } from '../../shared/lib/number';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { Select } from '../../shared/ui/Select';
import { PluginCatalogs } from './PluginCatalogs';
import { PluginSignIns } from './PluginSignIns';
import './plugin-settings.css';

const FORMAT = { claude: 'from Claude', codex: 'from Codex', portable: '' } as const;

/** One line naming what a plugin adds: "1 skill · 4 commands · hooks". */
export function pluginParts(plugin: PluginContents) {
  return [
    plugin.skills.length && countLabel(plugin.skills.length, 'skill'),
    plugin.commands.length && countLabel(plugin.commands.length, 'command'),
    plugin.agents.length && countLabel(plugin.agents.length, 'agent'),
    plugin.mcpServers.length && countLabel(plugin.mcpServers.length, 'MCP server'),
    plugin.hooks.length && 'hooks',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Settings > Plugins: the plugins added to this workspace, like an app's plugin manager. */
export function PluginSettings({ state }: { state: RuntimeState }) {
  const plugins = state.capabilities?.plugins ?? [];
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const [adding, setAdding] = useState<false | { source?: PluginSource; runnerId?: string }>(false);
  const [tab, setTab] = useState<'installed' | 'browse'>('installed');
  const [error, setError] = useState('');
  const shown = plugins.filter((plugin) =>
    `${plugin.name} ${plugin.displayName ?? ''} ${plugin.description ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const selected = plugins.find((plugin) => plugin.id === selectedId) ?? shown[0];
  async function run(work: () => Promise<unknown>) {
    setError('');
    try {
      await work();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  const toggle = (plugin: InstalledPlugin) =>
    run(() => command('setPluginEnabled', { pluginId: plugin.id, enabled: !plugin.enabled }));
  const tabs = (
    <header className="plugin-tabs">
      <div role="tablist" aria-label="Plugins">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'installed'}
          onClick={() => setTab('installed')}
        >
          Installed{plugins.length ? ` · ${plugins.length}` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'browse'}
          onClick={() => setTab('browse')}
        >
          Browse
        </button>
      </div>
      <button type="button" className="primary" onClick={() => setAdding({})}>
        Add plugin
      </button>
    </header>
  );
  const dialog = adding && (
    <AddPluginDialog state={state} initial={adding} onClose={() => setAdding(false)} />
  );
  if (tab === 'browse')
    return (
      <section className="plugin-settings browse" aria-label="Plugins">
        {tabs}
        <PluginCatalogs
          state={state}
          onInstall={(source, runnerId) => setAdding({ source, runnerId })}
        />
        {dialog}
      </section>
    );
  return (
    <section className="plugin-settings" aria-label="Plugins">
      <div className="plugin-list">
        {tabs}
        {plugins.length > 0 && (
          <input
            type="search"
            aria-label="Search plugins"
            placeholder="Search plugins"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {!plugins.length && (
          <p className="plugin-note">
            No plugins yet. Claude, Codex and Convoy plugins all work: add one from a git repository
            or a folder on a runner.
          </p>
        )}
        <ul>
          {shown.map((plugin) => (
            <li key={plugin.id} aria-current={plugin === selected || undefined}>
              <button type="button" className="plugin-row" onClick={() => setSelectedId(plugin.id)}>
                <span className="plugin-icon" aria-hidden="true">
                  {(plugin.displayName ?? plugin.name).slice(0, 1).toUpperCase()}
                </span>
                <span>
                  <span className="plugin-name">
                    <strong>{plugin.displayName ?? plugin.name}</strong>
                    <small>
                      {[plugin.version, FORMAT[plugin.format]].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                  {plugin.description && (
                    <span className="plugin-description">{plugin.description}</span>
                  )}
                  <span className="plugin-parts">{pluginParts(plugin)}</span>
                </span>
              </button>
              <PluginSwitch plugin={plugin} onToggle={() => void toggle(plugin)} />
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="plugin-error">
            {error}
          </p>
        )}
      </div>
      {selected && (
        <PluginDetail
          key={selected.id}
          plugin={selected}
          signIns={state.pluginSignIns?.[selected.id] ?? {}}
          runnerName={state.runners.find((runner) => runner.id === selected.runnerId)?.name}
          onToggle={() => void toggle(selected)}
          onRun={run}
        />
      )}
      {dialog}
    </section>
  );
}

function PluginSwitch({ plugin, onToggle }: { plugin: InstalledPlugin; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={plugin.enabled}
      aria-label={`${plugin.name} on`}
      className="plugin-switch"
      onClick={onToggle}
    />
  );
}

function PluginDetail({
  plugin,
  signIns,
  runnerName,
  onToggle,
  onRun,
}: {
  plugin: InstalledPlugin;
  signIns: Record<string, PluginSignIn>;
  runnerName?: string;
  onToggle: () => void;
  onRun: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const rows: [string, string][] = [
    ['Skills', plugin.skills.join(', ')],
    ['Commands', plugin.commands.map((name) => `/${name}`).join(', ')],
    ['Agents', plugin.agents.join(', ')],
    ['MCP servers', plugin.mcpServers.join(', ')],
    ['Hooks', plugin.hooks.join(', ')],
    ['Not supported yet', plugin.skipped.join(', ')],
  ];
  const source = plugin.source;
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    await onRun(work);
    setBusy(false);
  }
  return (
    <article className="plugin-detail" aria-label={plugin.name}>
      <header>
        <span className="plugin-icon" aria-hidden="true">
          {(plugin.displayName ?? plugin.name).slice(0, 1).toUpperCase()}
        </span>
        <div>
          <h2>{plugin.displayName ?? plugin.name}</h2>
          <small>
            {[
              plugin.version && `Version ${plugin.version}`,
              FORMAT[plugin.format] || 'Portable format',
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </div>
        <PluginSwitch plugin={plugin} onToggle={onToggle} />
      </header>
      {plugin.description && <p>{plugin.description}</p>}
      <h3>What it adds</h3>
      <dl>
        {rows
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <PluginAccess plugin={plugin} onRun={onRun} />
      <PluginSignIns plugin={plugin} signIns={signIns} onRun={onRun} />
      <h3>Installed from</h3>
      <dl>
        <div>
          <dt>Source</dt>
          <dd>
            <code>{source.kind === 'git' ? source.url : source.path}</code>
            {source.subdirectory && ` · ${source.subdirectory}`}
          </dd>
        </div>
        <div>
          <dt>Runner</dt>
          <dd>{runnerName ?? 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Revision</dt>
          <dd>
            <code>{plugin.digest.slice(0, 8)}</code> · pinned
          </dd>
        </div>
      </dl>
      <div className="plugin-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            void act(() =>
              command('installPlugin', { runnerId: plugin.runnerId, source, trusted: true }),
            )
          }
        >
          {busy ? 'Checking…' : 'Check for update'}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              if (
                await confirmAction(`Remove ${plugin.name}? Agents stop using it right away.`, {
                  confirmLabel: 'Remove',
                })
              )
                await command('removePlugin', { pluginId: plugin.id });
            })
          }
        >
          Remove
        </button>
      </div>
    </article>
  );
}

/** Whether the commands a plugin runs on its runner (local MCP servers, hooks) get the runner's access. */
function PluginAccess({
  plugin,
  onRun,
}: {
  plugin: InstalledPlugin;
  onRun: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const local = plugin.mcpServers.some((name) => !plugin.remoteServers?.[name]);
  if (!local && !plugin.hooks.length) return null;
  return (
    <>
      <h3>Access</h3>
      <label className="plugin-access">
        <span>Commands it runs</span>
        <Select
          value={plugin.sandbox ?? 'host'}
          onChange={(event) =>
            void onRun(() =>
              command('setPluginSandbox', {
                pluginId: plugin.id,
                sandbox: event.target.value as 'contained' | 'host',
              }),
            )
          }
        >
          <option
            value="host"
            data-description="Same access as you on the runner, like a VS Code extension"
          >
            Full access
          </option>
          <option
            value="contained"
            data-description="No network, read-only project files, no credentials"
          >
            Sandboxed
          </option>
        </Select>
      </label>
    </>
  );
}

function AddPluginDialog({
  state,
  initial,
  onClose,
}: {
  state: RuntimeState;
  /** Set when installing from a catalog: its source is checked right away. */
  initial: { source?: PluginSource; runnerId?: string };
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<PluginSource['kind']>(initial.source?.kind ?? 'git');
  const [location, setLocation] = useState(
    initial.source?.kind === 'git' ? initial.source.url : (initial.source?.path ?? ''),
  );
  const [subdirectory, setSubdirectory] = useState(initial.source?.subdirectory ?? '');
  const [runnerId, setRunnerId] = useState(initial.runnerId ?? state.runners[0]?.id ?? '');
  // A catalog's git ref has no field here; it holds until the person edits the source.
  const [ref, setRef] = useState(initial.source?.kind === 'git' ? initial.source.ref : undefined);
  const [found, setFound] = useState<PluginContents>();
  const [trusted, setTrusted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
    if (initial.source) void step();
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const source = (): PluginSource =>
    kind === 'git'
      ? {
          kind,
          url: location.trim(),
          ...(ref ? { ref } : {}),
          ...(subdirectory.trim() ? { subdirectory: subdirectory.trim() } : {}),
        }
      : {
          kind,
          path: location.trim(),
          ...(subdirectory.trim() ? { subdirectory: subdirectory.trim() } : {}),
        };
  async function step() {
    setBusy(true);
    setError('');
    try {
      if (!found) setFound((await command('inspectPlugin', { runnerId, source: source() })).result);
      else {
        await command('installPlugin', { runnerId, source: source(), trusted });
        onClose();
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  const edited = () => {
    setRef(undefined);
    setFound(undefined);
    setTrusted(false);
  };
  const problems = found?.diagnostics.filter((item) => item.level === 'error') ?? [];
  return (
    <dialog
      ref={dialog}
      className="plugin-dialog"
      aria-label="Add plugin"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          void step();
        }}
      >
        <h2>Add plugin</h2>
        <p>
          Claude, Codex and Convoy plugins all work. Convoy copies it to the runner and keeps this
          exact version until you update it.
        </p>
        <div className="plugin-kind" role="radiogroup" aria-label="Where the plugin is">
          {(['git', 'path'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              onClick={() => {
                setKind(value);
                setLocation('');
                edited();
              }}
            >
              {value === 'git' ? 'Git URL' : 'Folder on a runner'}
            </button>
          ))}
        </div>
        <label>
          {kind === 'git' ? 'Repository' : 'Path on the runner'}
          <input
            required
            value={location}
            placeholder={
              kind === 'git' ? 'https://github.com/owner/repo' : '/home/me/plugins/my-plugin'
            }
            onChange={(event) => {
              setLocation(event.target.value);
              edited();
            }}
          />
        </label>
        <label>
          <span>
            Plugin folder inside it <small>(optional)</small>
          </span>
          <input
            value={subdirectory}
            placeholder="plugins/my-plugin"
            onChange={(event) => {
              setSubdirectory(event.target.value);
              edited();
            }}
          />
        </label>
        <label>
          Runner
          <Select
            required
            value={runnerId}
            onChange={(event) => {
              setRunnerId(event.target.value);
              edited();
            }}
          >
            {state.runners.map((runner) => (
              <option key={runner.id} value={runner.id}>
                {runner.name}
              </option>
            ))}
          </Select>
        </label>
        {found && (
          <div className="plugin-found" role="status">
            <span>
              <strong>{[found.name, found.version].filter(Boolean).join(' ')}</strong> ·{' '}
              {found.format === 'portable'
                ? 'Portable format'
                : found.format === 'claude'
                  ? 'Claude format'
                  : 'Codex format'}
            </span>
            <span>{pluginParts(found) || 'Nothing Convoy can use yet.'}</span>
            {found.skipped.length > 0 && (
              <small>Not supported yet: {found.skipped.join(', ')}</small>
            )}
            {(found.hooks.length > 0 || found.hasExecutables || found.mcpServers.length > 0) && (
              <small>
                Its hooks, tools and servers run on the runner with your agents’ permissions.
              </small>
            )}
            {problems.map((item) => (
              <small key={item.message} className="plugin-error">
                {item.message}
              </small>
            ))}
          </div>
        )}
        {found && !problems.length && (
          <label className="plugin-trust">
            <input
              type="checkbox"
              checked={trusted}
              onChange={(event) => setTrusted(event.target.checked)}
            />
            I trust this plugin’s author.
          </label>
        )}
        {error && (
          <p role="alert" className="plugin-error">
            {error}
          </p>
        )}
        <div className="plugin-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !runnerId || (!!found && (!trusted || problems.length > 0))}
          >
            {busy ? (found ? 'Adding…' : 'Checking…') : found ? 'Add plugin' : 'Check plugin'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
