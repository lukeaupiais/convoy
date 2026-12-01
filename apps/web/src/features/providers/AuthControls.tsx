import { useState } from 'react';
import { api, type RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

export function AuthControls({ state }: { state: RuntimeState }) {
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const device = state.auth.device;
  const signingIn = ['starting', 'waiting'].includes(device.state);
  async function act(action: 'login' | 'disconnect') {
    const cancelling = action === 'disconnect' && signingIn;
    setWorking(true);
    setError('');
    try {
      await api(`/api/auth/${action}`, {});
    } catch (caught) {
      // Cancelling a sign-in stops it but answers with a busy error; there is nothing to report.
      if (!cancelling) setError(errorMessage(caught));
    } finally {
      setWorking(false);
    }
  }
  return (
    <details className="disclosure runtime-details">
      <summary>
        ChatGPT subscription · {state.auth.connected ? 'signed in' : 'not signed in'}
      </summary>
      <div className="runtime-toolbar">
        {state.auth.connected ? (
          <button className="secondary" disabled={working} onClick={() => act('disconnect')}>
            Disconnect
          </button>
        ) : signingIn ? (
          <button className="secondary" disabled={working} onClick={() => act('disconnect')}>
            Cancel sign-in
          </button>
        ) : (
          <button className="secondary" disabled={working} onClick={() => act('login')}>
            Sign in
          </button>
        )}
      </div>
      <p>
        Convoy signs in for you and keeps the credential private on this machine. You don&apos;t
        need an API key or any other tool.
      </p>
      {device.state === 'waiting' && (
        <p>
          Open{' '}
          {device.verificationUri &&
          /^https:\/\/(auth\.openai\.com|chatgpt\.com)\//.test(device.verificationUri) ? (
            <a href={device.verificationUri} target="_blank" rel="noreferrer">
              OpenAI device login
            </a>
          ) : (
            'the OpenAI device login page'
          )}{' '}
          and enter <strong>{device.userCode}</strong>.
        </p>
      )}
      {device.message && <p>{device.message}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
