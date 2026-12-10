import { useState } from 'react';
import { command, type RuntimeState } from '../../shared/api/runtime';
import { copyText } from '../../shared/lib/browser';
import { errorMessage } from '../../shared/lib/error';
import './ai-apps.css';

const guide = 'https://github.com/lukeaupiais/convoy/blob/main/docs/mcp.md';

/** Settings > AI apps: use Convoy from Claude and ChatGPT through its MCP server. */
export function AiAppsSettings({ state }: { state: RuntimeState }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const url = state.connectorUrl;
  const apps = state.connectedApps ?? [];

  async function run(action: () => Promise<void>) {
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  async function copy(label: string, value: string) {
    await copyText(value);
    setCopied(label);
  }

  return (
    <section className="ai-apps">
      <h2>AI apps</h2>
      <p>
        Use Convoy from Claude and ChatGPT. They can find, open, create and update tickets, follow
        workflow runs and hand tickets to agents, as you.
      </p>
      <h3>Claude and ChatGPT on the web</h3>
      {url ? (
        <>
          <div className="ai-apps-row">
            <div>
              Connector URL
              <small>
                Add it as a custom connector in Claude or ChatGPT and leave OAuth empty.
              </small>
              <code>{url}</code>
            </div>
            <button type="button" className="secondary" onClick={() => void copy('url', url)}>
              {copied === 'url' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="ai-apps-row">
            <div>
              Connection code
              <small>
                {code
                  ? `Enter it on the Convoy sign-in page. It works once, until ${new Date(code.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
                  : 'The Convoy sign-in page asks for one when you connect an app.'}
              </small>
              {code && <code className="ai-apps-code">{code.code}</code>}
            </div>
            <button
              type="button"
              className={code ? 'secondary' : undefined}
              onClick={() =>
                void run(async () => {
                  setCode((await command('createConnectionCode', {})).result);
                  setCopied('');
                })
              }
            >
              {code ? 'New code' : 'Get a connection code'}
            </button>
          </div>
        </>
      ) : (
        <p className="ai-apps-note">
          Claude and ChatGPT on the web need Convoy at a public HTTPS address. Publish one with a
          tunnel such as Tailscale Funnel and start Convoy with CONVOY_CONNECTOR_ORIGIN.{' '}
          <a href={guide} target="_blank" rel="noreferrer">
            How to set it up
          </a>
        </p>
      )}
      {error && (
        <p role="alert" className="ai-apps-error">
          {error}
        </p>
      )}
      <h3>Connected apps</h3>
      {apps.length ? (
        apps.map((app) => (
          <div className="ai-apps-row" key={app.id}>
            <div>
              {app.name}
              <small>Connected {new Date(app.connectedAt).toLocaleDateString()}</small>
            </div>
            <button
              type="button"
              className="secondary"
              onClick={() =>
                void run(() => command('disconnectConnectedApp', { id: app.id }).then(() => {}))
              }
            >
              Disconnect
            </button>
          </div>
        ))
      ) : (
        <p className="ai-apps-note">No apps are connected.</p>
      )}
      <h3>Claude Code, Claude Desktop and Codex</h3>
      <p className="ai-apps-note">
        Apps on this computer can run Convoy’s MCP server themselves with{' '}
        <code>node apps/cli/src/cli.mjs mcp</code> from the Convoy folder.{' '}
        <a href={guide} target="_blank" rel="noreferrer">
          Setup for each app
        </a>
      </p>
    </section>
  );
}
