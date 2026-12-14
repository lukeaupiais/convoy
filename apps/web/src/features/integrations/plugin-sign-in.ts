import { command } from '../../shared/api/runtime';

const SIGNED_IN = 'convoy-plugin-signed-in';

/**
 * Opens the plugin server's sign-in in a small window. It comes back to Convoy,
 * which finishes it (see finishPluginSignIn) and closes the window.
 */
export async function connectPlugin(pluginId: string, server: string) {
  const { url } = (await command('startPluginSignIn', { pluginId, server })).result;
  const opened = window.open(url, 'convoy-plugin-sign-in', 'popup,width=520,height=700');
  if (!opened) window.location.assign(url);
}

export function disconnectPlugin(pluginId: string, server: string) {
  return command('disconnectPluginSignIn', { pluginId, server });
}

/** Calls back when a sign-in window reports it finished. */
export function onPluginSignedIn(callback: () => void) {
  const listen = (event: MessageEvent) => {
    if (event.origin === window.location.origin && event.data?.type === SIGNED_IN) callback();
  };
  window.addEventListener('message', listen);
  return () => window.removeEventListener('message', listen);
}

/**
 * Run once when Convoy loads: a plugin sign-in returns here with ?code=…&state=cps_….
 * Finishes it, tells the window that started it, and closes; without one, cleans the address.
 */
export async function finishPluginSignIn(): Promise<string | undefined> {
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state');
  if (!state?.startsWith('cps_')) return undefined;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  let message: string;
  try {
    await command('finishPluginSignIn', {
      state,
      ...(params.get('code') ? { code: params.get('code')! } : {}),
      ...(params.get('error') ? { error: params.get('error')! } : {}),
    });
    message = 'Connected. You can close this window.';
    window.opener?.postMessage({ type: SIGNED_IN }, window.location.origin);
    if (window.opener) window.close();
  } catch (error) {
    message = error instanceof Error ? error.message : 'Sign-in failed.';
  }
  return message;
}
