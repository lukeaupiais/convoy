import { Network, RotateCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import {
  cursorMessage,
  readSystemViewMessage,
  SYSTEM_VIEW_SERVICE,
  systemViewPath,
} from './system-view';

/** A view a plugin serves beside the code (extensions.dev.convoy.code.views). */
export type PluginViewSource = { pluginId: string; view: string; title: string };

/**
 * The System view beside the code: the system viewer the runner's owner runs beside the
 * runner, declared as its `system-view` service, or a view a plugin serves, which Convoy
 * starts itself. It is served from an origin of its own as an app preview is. A viewer that
 * speaks the System view messages opens files here when clicked and follows the cursor.
 */
export function SystemPane({
  source,
  workspace,
  at,
  withControl,
  openFile,
  close,
}: {
  /** A plugin's view; without it, the runner's `system-view` service. */
  source?: PluginViewSource;
  /** The workspace's folder on its runner: the viewer shows that repository's system. */
  workspace?: string;
  /** The open file and the cursor's line, which the picture follows. */
  at?: { path: string; line: number };
  withControl: <T>(run: (sessionId: string) => Promise<T>) => Promise<T>;
  openFile: (path: string, line?: number) => void;
  close: () => void;
}) {
  const [origin, setOrigin] = useState('');
  const [entry, setEntry] = useState('');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [silent, setSilent] = useState(false);
  const [load, setLoad] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const control = useRef(withControl);
  control.current = withControl;
  const opener = useRef(openFile);
  opener.current = openFile;
  const cursor = useRef(at);
  cursor.current = at;

  useEffect(() => {
    let live = true;
    setError('');
    setOrigin('');
    setReady(false);
    setSilent(false);
    control
      .current((sessionId) =>
        source
          ? command('openPluginView', {
              sessionId,
              pluginId: source.pluginId,
              view: source.view,
              host: window.location.origin,
            })
          : command('openService', {
              sessionId,
              service: SYSTEM_VIEW_SERVICE,
              path: systemViewPath(window.location.origin, workspace),
            }),
      )
      .then(({ result }) => {
        if (!live) return;
        setEntry(result.url);
        setOrigin(result.origin);
      })
      .catch((caught) => live && setError(errorMessage(caught)));
    return () => {
      live = false;
    };
  }, [workspace, load, source?.pluginId, source?.view]);
  // A declared viewer that never says it is ready isn't running on that port.
  useEffect(() => {
    if (!origin || ready || source) return;
    const timer = setTimeout(() => setSilent(true), 5000);
    return () => clearTimeout(timer);
  }, [origin, ready, source]);
  const tell = (path: string, line: number) =>
    frame.current?.contentWindow?.postMessage(cursorMessage(path, line), origin);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const message = readSystemViewMessage(event.data);
      if (message?.type === 'ready') {
        setReady(true);
        setSilent(false);
        if (cursor.current) tell(cursor.current.path, cursor.current.line);
      } else if (message?.type === 'open') opener.current(message.path, message.line);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin]);
  useEffect(() => {
    if (ready && at) tell(at.path, at.line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, at?.path, at?.line]);

  const title = source?.title ?? 'System';
  return (
    <section className="code-preview" aria-label={`${title} view`}>
      <div className="code-tabs" role="tablist">
        <div className="code-tab" role="tab" aria-selected="true">
          <span className="code-preview-title">
            <Network size={13} />
            {title}
          </span>
          <button
            className="code-tab-close"
            aria-label={`Reload ${title} view`}
            onClick={() => setLoad((n) => n + 1)}
          >
            <RotateCw size={13} />
          </button>
          <button className="code-tab-close" aria-label={`Close ${title} view`} onClick={close}>
            <X size={13} />
          </button>
        </div>
      </div>
      {error ? (
        <p className="code-error" role="alert">
          {error}
        </p>
      ) : (
        <>
          {silent && (
            <p className="code-system-start" role="status">
              The runner&apos;s system viewer isn&apos;t answering. Its owner runs one beside the
              runner, such as <code>deepthought-graph view --port 8765 --workspaces DIR</code>, and
              declares it as{' '}
              <code>CONVOY_RUNNER_SERVICES=&apos;{'{"system-view": 8765}'}&apos;</code>.
            </p>
          )}
          {origin && (
            <iframe
              key={entry}
              ref={frame}
              className="code-preview-frame"
              title={`${title} view`}
              src={entry}
            />
          )}
        </>
      )}
    </section>
  );
}
