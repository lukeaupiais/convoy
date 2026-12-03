import type { CodeExtension, Installed } from './extensions';
import { ExtensionTile, type ExtensionActions } from './ExtensionsView';

/** An extension's page, opened as an editor tab the way VS Code shows one. */
export function ExtensionPage({
  extension,
  installed,
  actions,
}: {
  extension: CodeExtension;
  installed: Installed;
  actions: ExtensionActions;
}) {
  const state = installed[extension.id];
  return (
    <article className="code-ext-page">
      <header>
        <ExtensionTile extension={extension} large />
        <div>
          <h1>{extension.name}</h1>
          <p className="code-ext-publisher">
            {extension.publisher} · {extension.source}
          </p>
          <p>{extension.description}.</p>
          <div className="code-ext-actions">
            {state ? (
              <>
                {extension.themes && state.enabled && (
                  <button className="primary" onClick={actions.selectTheme}>
                    Set Color Theme
                  </button>
                )}
                <button
                  className="secondary"
                  onClick={() => actions.setEnabled(extension.id, !state.enabled)}
                >
                  {state.enabled ? 'Disable' : 'Enable'}
                </button>
                {!extension.builtIn && (
                  <button className="secondary" onClick={() => actions.uninstall(extension.id)}>
                    Uninstall
                  </button>
                )}
              </>
            ) : (
              <button className="primary" onClick={() => actions.install(extension.id)}>
                Install
              </button>
            )}
          </div>
        </div>
      </header>
      <h2>What you get</h2>
      <ul>
        {extension.details.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </article>
  );
}
