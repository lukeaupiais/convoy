import { useState, type ReactNode } from 'react';
import { api, type RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

/** The ChatGPT subscription's sign-in, shown as its connection's actions; `children` adds more. */
export function AuthControls({
  state,
  children,
  signInLabel = 'Sign in',
}: {
  state: RuntimeState;
  children?: ReactNode;
  /** The sign-in button's words, and whether it leads (a primary button) where it says more. */
  signInLabel?: string;
}) {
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
    <>
      <div className="provider-actions">
        {state.auth.connected ? (
          <button
            type="button"
            className="secondary"
            disabled={working}
            onClick={() => act('disconnect')}
          >
            Sign out
          </button>
        ) : signingIn ? (
          <button
            type="button"
            className="secondary"
            disabled={working}
            onClick={() => act('disconnect')}
          >
            Cancel sign-in
          </button>
        ) : (
          <button
            type="button"
            className={signInLabel === 'Sign in' ? 'secondary' : 'primary'}
            disabled={working}
            onClick={() => act('login')}
          >
            {signInLabel}
          </button>
        )}
        {children}
      </div>
      <div className="provider-auth-notes">
        {!state.auth.connected && !signingIn && (
          <p>
            Convoy signs in for you and keeps the credential private on this machine. You don&apos;t
            need an API key or any other tool.
          </p>
        )}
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
      </div>
    </>
  );
}
