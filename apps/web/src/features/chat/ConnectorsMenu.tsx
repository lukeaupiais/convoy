import { Plug, Settings } from 'lucide-react';
import type { InstalledPlugin, PluginSignIn, Session } from '../../shared/api/runtime';
import { countLabel } from '../../shared/lib/number';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';

const toolCount = (plugin: InstalledPlugin) =>
  Object.values(plugin.mcpTools ?? {}).reduce(
    (sum, server) => sum + (server.tools?.length ?? 0),
    0,
  );

/** Enabled plugins that bring tools, each on in every chat until it is turned off here. */
export function ConnectorsMenu({
  session,
  plugins,
  signIns,
  disabled,
  onChange,
  onConnect,
}: {
  session: Session;
  plugins: InstalledPlugin[];
  /** Per plugin, the remote servers this person signs in to and whether they have. */
  signIns: Record<string, Record<string, PluginSignIn>>;
  disabled?: boolean;
  onChange: (pluginId: string, on: boolean) => void;
  onConnect: (pluginId: string, server: string) => void;
}) {
  const menu = useDetailsPopover();
  const withTools = plugins.filter((plugin) => plugin.enabled && toolCount(plugin) > 0);
  if (!withTools.length) return null;
  const off = new Set(session.pluginsOff ?? []);
  const on = withTools.filter(
    (plugin) => !off.has(plugin.id) && plugin.runnerId === session.runnerId,
  );
  return (
    <details className="composer-popover connectors-menu" ref={menu}>
      <summary
        aria-label={`Connectors: ${on.length} on`}
        title="Connectors"
        aria-disabled={disabled}
        onClick={(event) => {
          if (disabled) event.preventDefault();
        }}
      >
        <Plug size={16} aria-hidden="true" />
        {on.length > 0 && <span className="connectors-menu-dot" aria-hidden="true" />}
      </summary>
      <div className="composer-popover-panel connectors-menu-panel" role="menu">
        <div className="connectors-menu-heading">Connectors</div>
        {withTools.map((plugin) => {
          // A plugin's tools run where its files are, so a chat on another runner can't use them,
          // unless they come from a remote server people sign in to, which needs no files.
          const elsewhere =
            plugin.runnerId !== session.runnerId && !Object.keys(plugin.remoteServers ?? {}).length;
          const checked = !off.has(plugin.id);
          const signIn = Object.entries(signIns[plugin.id] ?? {}).find(
            ([, value]) => !value.connected,
          )?.[0];
          return (
            <div key={plugin.id} className="connectors-menu-row">
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={checked && !elsewhere}
                disabled={elsewhere}
                title={elsewhere ? 'Installed on another runner' : undefined}
                onClick={() => onChange(plugin.id, !checked)}
              >
                <span className="connectors-menu-name">{plugin.displayName ?? plugin.name}</span>
                <small>{countLabel(toolCount(plugin), 'tool')}</small>
                <span
                  className={`connectors-menu-switch${checked && !elsewhere ? ' on' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {signIn && !elsewhere && (
                <button
                  type="button"
                  role="menuitem"
                  className="connectors-menu-connect"
                  onClick={() => onConnect(plugin.id, signIn)}
                >
                  Connect {plugin.displayName ?? plugin.name}
                  <small>Sign in to use its tools</small>
                </button>
              )}
            </div>
          );
        })}
        <a className="connectors-menu-manage" href="#/settings/plugins">
          <Settings size={14} aria-hidden="true" /> Manage plugins
        </a>
      </div>
    </details>
  );
}
