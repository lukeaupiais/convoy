import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { command } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { localAddresses, type LocalAddress } from './ports';

/**
 * VS Code's Simple Browser: an editor group showing an app running in the workspace, with
 * back, forward, reload and an address bar. The app is served from an origin of its own.
 */
export function PreviewPane({
  address,
  reloads,
  withControl,
  open,
  openInTab,
  close,
}: {
  address: LocalAddress;
  /** Changes whenever a file is saved, which reloads the preview. */
  reloads: number;
  withControl: <T>(run: (sessionId: string) => Promise<T>) => Promise<T>;
  /** Shows another port's address in this preview. */
  open: (address: LocalAddress) => void;
  openInTab: (address: LocalAddress) => void;
  close: () => void;
}) {
  const [origin, setOrigin] = useState('');
  const [entry, setEntry] = useState('');
  // Where the app says it is, and where the next load of the frame goes.
  const [path, setPath] = useState(address.path);
  const [target, setTarget] = useState(address.path);
  const [load, setLoad] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const [typed, setTyped] = useState(address.path);
  const [error, setError] = useState('');
  const control = useRef(withControl);
  control.current = withControl;

  // Opening issues a one-time entry address; later loads use the preview's own origin.
  useEffect(() => {
    let live = true;
    setError('');
    setOrigin('');
    setLoad(0);
    setPath(address.path);
    setTarget(address.path);
    setTyped(address.path);
    control
      .current((sessionId) =>
        command('openPreview', { sessionId, port: address.port, path: address.path }),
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
  }, [address]);
  const reload = () => {
    setTarget(path);
    setLoad((value) => value + 1);
  };
  const saved = useRef(reloads);
  useEffect(() => {
    if (saved.current === reloads) return;
    saved.current = reloads;
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloads]);
  // Each page of the app reports its address, so the address bar follows links clicked in it.
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const reported = event.data?.convoyPreview;
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      if (typeof reported !== 'string' || !reported.startsWith('/')) return;
      setPath(reported);
      setTyped(reported);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [origin]);
  // Back and forward move through the app's own history, as a browser's buttons do.
  const step = (direction: 'back' | 'forward') =>
    frame.current?.contentWindow?.postMessage({ convoyPreview: direction }, origin);
  function submit() {
    const text = typed.trim();
    const local = localAddresses(/^https?:/.test(text) ? text : `http://${text}`)[0];
    if (local && local.port !== address.port) return open(local);
    const next = local?.path ?? (text.startsWith('/') ? text : `/${text}`);
    setTyped(next);
    setTarget(next);
    setLoad((value) => value + 1);
  }
  const src = !origin ? '' : load === 0 ? entry : `${origin}${target}`;

  return (
    <section className="code-preview" aria-label={`Preview of localhost:${address.port}`}>
      <div className="code-tabs" role="tablist">
        <div className="code-tab" role="tab" aria-selected="true">
          <span className="code-preview-title">
            <Globe size={13} />
            localhost:{address.port}
          </span>
          <button className="code-tab-close" aria-label="Close preview" onClick={close}>
            <X size={13} />
          </button>
        </div>
      </div>
      <form
        className="code-preview-nav"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <button type="button" aria-label="Back" onClick={() => step('back')}>
          <ArrowLeft size={15} />
        </button>
        <button type="button" aria-label="Forward" onClick={() => step('forward')}>
          <ArrowRight size={15} />
        </button>
        <button type="button" aria-label="Reload" onClick={reload}>
          <RotateCw size={15} />
        </button>
        <label className="code-preview-address">
          <span>localhost:{address.port}</span>
          <input
            aria-label="Address"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            spellCheck={false}
          />
        </label>
        <button
          type="button"
          aria-label="Open in new tab"
          title="Open in new tab"
          onClick={() => openInTab({ port: address.port, path })}
        >
          <ExternalLink size={15} />
        </button>
      </form>
      {error ? (
        <p className="code-error" role="alert">
          {error}
        </p>
      ) : (
        src && (
          <iframe
            key={load}
            ref={frame}
            className="code-preview-frame"
            title="App preview"
            src={src}
          />
        )
      )}
    </section>
  );
}
