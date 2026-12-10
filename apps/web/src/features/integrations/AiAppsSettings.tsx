import { useState } from 'react';
import {
  command,
  type AiAppAccess,
  type ConnectedApp,
  type RuntimeState,
} from '../../shared/api/runtime';
import { copyText } from '../../shared/lib/browser';
import { errorMessage } from '../../shared/lib/error';
import { Select } from '../../shared/ui/Select';
import './ai-apps.css';

const guide = 'https://github.com/lukeaupiais/convoy/blob/main/docs/mcp.md';
const accessWords = { read: 'Can only read', write: 'Can read and change' } as const;
const policyWords: Record<AiAppAccess, string> = {
  off: 'Off',
  read: 'Read only',
  write: 'Read and change',
};

/** Settings > AI apps: use Convoy from Claude and ChatGPT through its MCP server. */
export function AiAppsSettings({ state }: { state: RuntimeState }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const url = state.connectorUrl;
  // On a public deployment the sign-in page is Convoy itself, so being signed in is enough.
  const signInHere = Boolean(url && new URL(url).origin === window.location.origin);
  const apps = state.connectedApps ?? [];
  const organization = state.organizations?.find(
    (candidate) => candidate.id === state.activeContext?.organizationId,
  );
  // A personal organization has only you in it, so it has nothing to administer.
  const admin = organization?.kind === 'personal' ? undefined : state.aiAppAdministration;

  async function run(action: () => Promise<unknown>) {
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
  const appRow = (app: ConnectedApp, owner?: string, organizationId?: string) => (
    <div className="ai-apps-row" key={app.id}>
      <div>
        {app.name}
        {owner && ` · ${owner}`}
        <small>
          {app.access ? `${accessWords[app.access]} · ` : ''}Connected{' '}
          {new Date(app.connectedAt).toLocaleDateString()}
        </small>
      </div>
      <button
        type="button"
        className="secondary"
        onClick={() =>
          void run(() =>
            command('disconnectConnectedApp', {
              id: app.id,
              ...(organizationId ? { organizationId } : {}),
            }),
          )
        }
      >
        Disconnect
      </button>
    </div>
  );

  return (
    <section className="ai-apps">
      <h2>AI apps</h2>
      <p>
        Use Convoy from Claude and ChatGPT. They can find, open, create and update tickets, follow
        workflow runs and hand tickets to agents, as you.
      </p>
      {state.aiAppAccess === 'off' && !admin && (
        <p className="ai-apps-note">
          {organization?.displayName ?? 'Your organization'} has not turned on AI apps. Ask an admin
          to turn them on.
        </p>
      )}
      <h3>Claude and ChatGPT on the web</h3>
      {url ? (
        <>
          <div className="ai-apps-row">
            <div>
              Connector URL
              <small>
                Add it as a custom connector in Claude or ChatGPT and leave OAuth empty.
                {signInHere && ' When the app opens Convoy, choose Connect.'}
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
                  : signInHere
                    ? 'Only needed when you connect from a browser that isn’t signed in to Convoy.'
                    : 'The Convoy sign-in page asks for one when you connect an app.'}
              </small>
              {code && <code className="ai-apps-code">{code.code}</code>}
            </div>
            <button
              type="button"
              className={code || signInHere ? 'secondary' : undefined}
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
          Claude and ChatGPT on the web need Convoy at a public HTTPS address: set
          CONVOY_PUBLIC_ORIGIN, or publish this computer with a tunnel such as Tailscale Funnel and
          set CONVOY_CONNECTOR_ORIGIN.{' '}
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
      <h3>Your connected apps</h3>
      {apps.length ? (
        apps.map((app) => appRow(app))
      ) : (
        <p className="ai-apps-note">No apps are connected.</p>
      )}
      {admin && (
        <>
          <h3>{organization?.displayName ?? 'Organization'}</h3>
          <div className="ai-apps-row">
            <label htmlFor="ai-apps-access">
              What AI apps may do
              <small>Applies to every member’s apps, whatever access they gave them.</small>
            </label>
            <Select
              id="ai-apps-access"
              aria-label="What AI apps may do"
              value={admin.access}
              onChange={(event) =>
                void run(() =>
                  command('setAiAppAccess', {
                    organizationId: admin.organizationId,
                    access: event.target.value as AiAppAccess,
                  }),
                )
              }
            >
              {(Object.keys(policyWords) as AiAppAccess[]).map((level) => (
                <option key={level} value={level}>
                  {policyWords[level]}
                </option>
              ))}
            </Select>
          </div>
          {admin.apps.length ? (
            admin.apps.map((app) => appRow(app, app.userName, admin.organizationId))
          ) : (
            <p className="ai-apps-note">No member has connected an app.</p>
          )}
        </>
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
