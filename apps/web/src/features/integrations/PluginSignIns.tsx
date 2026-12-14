import { useState } from 'react';
import { command, type InstalledPlugin, type PluginSignIn } from '../../shared/api/runtime';
import { formatDateTime } from '../../shared/lib/time';
import { connectPlugin, disconnectPlugin } from './plugin-sign-in';

/**
 * Remote servers each person signs in to themselves, and the sign-in app
 * (OAuth client) the workspace gives them when the plugin doesn't bring one.
 */
export function PluginSignIns({
  plugin,
  signIns,
  onRun,
}: {
  plugin: InstalledPlugin;
  signIns: Record<string, PluginSignIn>;
  onRun: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const servers = Object.keys(plugin.remoteServers ?? {});
  const [editing, setEditing] = useState<string | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  if (!servers.length) return null;
  return (
    <>
      <h3>Sign-in</h3>
      <dl className="plugin-sign-ins">
        {servers.map((server) => {
          const status = signIns[server] ?? { connected: false, clientConfigured: false };
          return (
            <div key={server}>
              <dt>{server}</dt>
              <dd>
                <span>
                  {status.connected
                    ? `Connected${status.connectedAt ? ` · ${formatDateTime(status.connectedAt)}` : ''}`
                    : 'Not connected'}
                </span>
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    void onRun(() =>
                      status.connected
                        ? disconnectPlugin(plugin.id, server)
                        : connectPlugin(plugin.id, server),
                    )
                  }
                >
                  {status.connected ? 'Disconnect' : 'Connect'}
                </button>
              </dd>
              <dt>Sign-in app</dt>
              <dd>
                {editing === server ? (
                  <form
                    className="plugin-sign-in-client"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void onRun(async () => {
                        await command('setPluginSignInClient', {
                          pluginId: plugin.id,
                          server,
                          clientId,
                          ...(clientSecret ? { clientSecret } : {}),
                        });
                        setEditing(null);
                      });
                    }}
                  >
                    <input
                      aria-label="Client ID"
                      placeholder="Client ID"
                      value={clientId}
                      onChange={(event) => setClientId(event.target.value)}
                    />
                    <input
                      aria-label="Client secret"
                      placeholder="Client secret (if it has one)"
                      type="password"
                      autoComplete="off"
                      value={clientSecret}
                      onChange={(event) => setClientSecret(event.target.value)}
                    />
                    <button type="submit" className="primary">
                      Save
                    </button>
                    <button type="button" className="secondary" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span>
                      {status.clientConfigured
                        ? 'Set by this workspace'
                        : status.sharedSignIn
                          ? 'Convoy’s shared sign-in'
                          : 'Not set'}
                    </span>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setClientId('');
                        setClientSecret('');
                        setEditing(server);
                      }}
                    >
                      {status.clientConfigured ? 'Change' : 'Set'}
                    </button>
                    {status.clientConfigured && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          void onRun(() =>
                            command('setPluginSignInClient', { pluginId: plugin.id, server }),
                          )
                        }
                      >
                        Remove
                      </button>
                    )}
                  </>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="plugin-note">
        Each person connects their own account. Services Convoy’s shared sign-in covers need no
        setup. For others, if Connect says the plugin needs a sign-in app, create an OAuth client
        with the service and set its client ID here.
      </p>
    </>
  );
}
