import { GitMerge } from 'lucide-react';
import { useState } from 'react';
import { command, type PullRequestLink, type RuntimeState } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { defaultModel } from '../../shared/lib/models';

/** How many fixes the agent may try; the daemon stops after this many. */
const MAX_FIXES = 3;

/** The status line for a pull request with Fix CI and merge on, or undefined when it is off. */
export function fixCiStatus(pull: PullRequestLink) {
  const watch = pull.autoMerge;
  if (!watch) return undefined;
  const attempt = watch.attempts.at(-1);
  if (watch.status === 'fixing')
    return {
      tone: 'working',
      title: 'Fixing CI',
      text: `The agent is fixing ${attempt?.checks.join(', ') ?? 'the checks'}, attempt ${watch.attempts.length} of ${MAX_FIXES}. Merges when every check passes.`,
    };
  if (watch.status === 'merged')
    return { tone: 'done', title: 'Merged', text: 'Convoy merged it once every check passed.' };
  if (watch.status === 'stopped')
    return { tone: 'stopped', title: 'Fix CI and merge stopped', text: watch.message ?? '' };
  return {
    tone: 'working',
    title: 'Waiting for checks',
    text:
      watch.message ??
      `${attempt ? 'The fix is pushed. ' : ''}Merges when every check passes; fixes failed checks first.`,
  };
}

/** Turns Fix CI and merge on or off. */
export function useFixCi(state: RuntimeState, pull: PullRequestLink | undefined) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function set(on: boolean) {
    if (!pull || busy) return;
    setBusy(true);
    setError('');
    try {
      await command('setAutoMerge', {
        id: pull.id,
        on,
        ...(on ? { model: defaultModel(state) } : {}),
      });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, set };
}

/** The strip under the review page's title while Fix CI and merge is on, stopped or done. */
export function FixCiStrip({
  pull,
  busy,
  set,
  openChat,
}: {
  pull: PullRequestLink;
  busy: boolean;
  set: (on: boolean) => void;
  openChat?: (conversationId: string) => void;
}) {
  const status = fixCiStatus(pull);
  if (!status) return null;
  const chat = pull.autoMerge?.sessionId ?? pull.autoMerge?.attempts.at(-1)?.sessionId;
  return (
    <section className={`fix-ci is-${status.tone}`} aria-label="Fix CI and merge" role="status">
      <GitMerge size={16} aria-hidden="true" />
      <p>
        <strong>{status.title}</strong>
        {status.text && <span> · {status.text}</span>}
      </p>
      {chat && openChat && (
        <button type="button" className="secondary" onClick={() => openChat(chat)}>
          Open chat
        </button>
      )}
      {status.tone === 'working' && (
        <button type="button" className="secondary" disabled={busy} onClick={() => set(false)}>
          Stop
        </button>
      )}
      {status.tone === 'stopped' && pull.state === 'open' && (
        <button type="button" className="secondary" disabled={busy} onClick={() => set(true)}>
          Try again
        </button>
      )}
    </section>
  );
}
