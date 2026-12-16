import { ChevronDown, ChevronRight, Settings } from 'lucide-react';
import { useState } from 'react';
import { languages } from '@codemirror/language-data';
import type { CodePlugin } from '../../shared/api/runtime';
import { Menu } from '../../shared/ui/Menu';
import { catalog, type CodeExtension, type Installed } from './extensions';

/** The extension's mark: its first letter on a tile, as VS Code shows an icon. */
export function ExtensionTile({ extension, large }: { extension: CodeExtension; large?: boolean }) {
  return (
    <span className={large ? 'code-ext-tile is-large' : 'code-ext-tile'} aria-hidden="true">
      {extension.name[0]}
    </span>
  );
}

/** Install, Enable or Disable, and Uninstall, as VS Code's extension gear offers them. */
export type ExtensionActions = {
  install: (id: string) => void;
  setEnabled: (id: string, enabled: boolean) => void;
  uninstall: (id: string) => void;
  /** Opens Select Color Theme. */
  selectTheme: () => void;
};

/** What a Convoy plugin adds to Code, in a few words. */
export function pluginAdds(plugin: CodePlugin) {
  return [
    ...plugin.views.map((view) => `${view.title} view`),
    plugin.commands.length === 1
      ? '1 command'
      : plugin.commands.length && `${plugin.commands.length} commands`,
    plugin.languageServers.length && 'language server',
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * VS Code's Extensions view: search, then what you installed, what is available and what is
 * built in. Editor add-ons are yours, in this browser. Convoy plugins that add to Code are
 * listed too, but they belong to all of Convoy and are managed in Settings › Plugins.
 */
export function ExtensionsView({
  installed,
  plugins = [],
  selected,
  select,
  actions,
}: {
  installed: Installed;
  plugins?: CodePlugin[];
  selected?: string;
  select: (id: string) => void;
  actions: ExtensionActions;
}) {
  const [query, setQuery] = useState('');
  const [builtInOpen, setBuiltInOpen] = useState(false);
  const words = query.trim().toLowerCase();
  const matches = catalog.filter((extension) =>
    `${extension.name} ${extension.description} ${extension.publisher}`
      .toLowerCase()
      .includes(words),
  );
  const mine = matches.filter((extension) => installed[extension.id]);
  const available = matches.filter((extension) => !installed[extension.id]);
  const builtIn = languages.filter((language) => language.name.toLowerCase().includes(words));
  const fromPlugins = plugins.filter((plugin) => plugin.name.toLowerCase().includes(words));
  const row = (extension: CodeExtension) => {
    const state = installed[extension.id];
    return (
      <li key={extension.id} className="code-ext" aria-current={extension.id === selected}>
        <button className="code-ext-open" onClick={() => select(extension.id)}>
          <ExtensionTile extension={extension} />
          <span className="code-ext-text">
            <strong>{extension.name}</strong>
            <span>{extension.description}</span>
            <span className="code-ext-publisher">
              {extension.publisher}
              {state && !state.enabled && ' · Disabled'}
            </span>
          </span>
        </button>
        {state ? (
          <Menu
            label={`Manage ${extension.name}`}
            className="code-ext-manage"
            trigger={<Settings size={13} aria-hidden="true" />}
          >
            {extension.themes && state.enabled && (
              <button onClick={actions.selectTheme}>Set Color Theme</button>
            )}
            <button onClick={() => actions.setEnabled(extension.id, !state.enabled)}>
              {state.enabled ? 'Disable' : 'Enable'}
            </button>
            {!extension.builtIn && (
              <button onClick={() => actions.uninstall(extension.id)}>Uninstall</button>
            )}
          </Menu>
        ) : (
          <button
            className="code-ext-install primary"
            onClick={() => actions.install(extension.id)}
          >
            Install
          </button>
        )}
      </li>
    );
  };
  return (
    <div className="code-extensions">
      <h2>Extensions</h2>
      <input
        className="code-ext-search"
        type="search"
        placeholder="Search extensions"
        aria-label="Search extensions"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {mine.length > 0 && (
        <section aria-label="Installed">
          <h3>
            Installed <span>{mine.length}</span>
          </h3>
          <ul>{mine.map(row)}</ul>
        </section>
      )}
      {fromPlugins.length > 0 && (
        <section aria-label="From Convoy plugins">
          <h3>
            From Convoy plugins <span>{fromPlugins.length}</span>
          </h3>
          <ul>
            {fromPlugins.map((plugin) => (
              <li key={plugin.pluginId} className="code-ext">
                <span className="code-ext-open">
                  <span className="code-ext-tile" aria-hidden="true">
                    {plugin.name[0]?.toUpperCase()}
                  </span>
                  <span className="code-ext-text">
                    <strong>{plugin.name}</strong>
                    <span>{pluginAdds(plugin)}</span>
                    <a className="code-ext-publisher" href="#/settings/plugins">
                      Manage in Settings › Plugins
                    </a>
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {available.length > 0 && (
        <section aria-label="Available">
          <h3>
            Available <span>{available.length}</span>
          </h3>
          <ul>{available.map(row)}</ul>
        </section>
      )}
      <section aria-label="Built-in" className="code-ext-builtin">
        <h3>
          <button aria-expanded={builtInOpen} onClick={() => setBuiltInOpen(!builtInOpen)}>
            {builtInOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            Built-in
            <span>Languages · {builtIn.length}</span>
          </button>
        </h3>
        {builtInOpen && (
          <ul className="code-ext-languages">
            {builtIn.map((language) => (
              <li key={language.name}>{language.name}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
