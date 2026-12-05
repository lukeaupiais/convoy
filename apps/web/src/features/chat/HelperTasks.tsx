import { useEffect, useState } from 'react';
import { Layers, Square } from 'lucide-react';
import { command, type ChatHelper } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { toolName } from '../../shared/lib/tool-names';
import { useDetailsPopover } from '../../shared/ui/useDetailsPopover';

const LIVE = ['working', 'queued', 'needs_you'];
const live = (helper: ChatHelper) => LIVE.includes(helper.status);
const WORDS: Record<ChatHelper['status'], string> = {
  working: 'Working',
  queued: 'Queued',
  needs_you: 'Needs you',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Failed',
};

/** Re-renders every second while any helper works, so times count up. */
function useTick(active: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
}
function elapsed(helper: ChatHelper) {
  const end = helper.finishedAt ? Date.parse(helper.finishedAt) : Date.now();
  const seconds = Math.max(0, Math.round((end - Date.parse(helper.startedAt)) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
const dot = (helper: ChatHelper) => (
  <span className={`helper-dot is-${helper.status}`} aria-hidden="true" />
);

/** One helper in the transcript, where the agent started it. */
export function HelperRow({ helper, open }: { helper: ChatHelper; open: (id: string) => void }) {
  useTick(live(helper));
  return (
    <button type="button" className="helper-row" onClick={() => open(helper.conversationId)}>
      {dot(helper)}
      <span className="helper-title">{helper.title}</span>
      <small>
        {WORDS[helper.status]} · {elapsed(helper)}
      </small>
    </button>
  );
}

/** "2 running" in the chat header, opening the chat's background tasks. */
export function BackgroundTasks({
  helpers,
  open,
}: {
  helpers: ChatHelper[];
  open: (id: string) => void;
}) {
  const popover = useDetailsPopover();
  const [error, setError] = useState('');
  const running = helpers.filter(live).length;
  useTick(running > 0);
  if (!helpers.length) return null;
  async function stop(helper: ChatHelper) {
    setError('');
    try {
      await command('claim', { sessionId: helper.sessionId, label: 'Web chat' });
      await command('stop', { sessionId: helper.sessionId });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  return (
    <details className="background-tasks" ref={popover}>
      <summary aria-label="Background tasks" title="Background tasks">
        <Layers size={15} aria-hidden="true" />
        {running ? (
          <>
            <b>{running}</b> running
          </>
        ) : (
          'Helpers'
        )}
      </summary>
      <div className="background-tasks-menu" role="dialog" aria-label="Background tasks">
        <h3>Background tasks</h3>
        {helpers.map((helper) => (
          <div className="background-task" key={helper.sessionId}>
            {dot(helper)}
            <button
              type="button"
              className="background-task-open"
              onClick={() => open(helper.conversationId)}
            >
              <span>{helper.title}</span>
              <small>
                {helper.status === 'working' && helper.lastTool
                  ? `${toolName(helper.lastTool)}${helper.lastArgs ? ` ${helper.lastArgs}` : ''}`
                  : WORDS[helper.status]}
              </small>
            </button>
            <small>{elapsed(helper)}</small>
            {live(helper) && (
              <button
                type="button"
                className="background-task-stop"
                aria-label={`Stop ${helper.title}`}
                title="Stop"
                onClick={() => void stop(helper)}
              >
                <Square size={10} fill="currentColor" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}
