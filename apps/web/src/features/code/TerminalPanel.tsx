import { ChevronDown, ChevronUp, ExternalLink, Globe } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { command } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { localAddresses, portScanner, type LocalAddress } from './ports';

export type PanelView = 'terminal' | 'ports' | 'problems' | 'output';

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * VS Code's terminal panel: a real shell in the workspace, drawn by xterm.js. Output is read
 * from where the last read stopped, and every keystroke is sent as typed. Local addresses a
 * server prints become links and are listed under Ports, as VS Code does.
 */
export function TerminalPanel({
  sessionId,
  withControl,
  ports,
  onAddress,
  preview,
  openInTab,
  view,
  setView,
  problems,
  output,
}: {
  sessionId: string;
  /** Runs a command, taking control of the workspace back once if this tab lost it. */
  withControl: <T>(run: (sessionId: string) => Promise<T>) => Promise<T>;
  /** Ports seen in the terminal's output, listed under Ports. */
  ports: number[];
  onAddress: (address: LocalAddress) => void;
  preview: (address: LocalAddress) => void;
  openInTab: (address: LocalAddress) => void;
  /** The panel's tab, which the status bar's problem counts also choose. */
  view: PanelView;
  setView: (view: PanelView) => void;
  problems: { count: number; content: ReactNode };
  /** What a plugin's command printed, under Output, once one has run. */
  output?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
  // Choosing a tab from outside, such as the status bar, shows the panel.
  useEffect(() => setOpen(true), [view]);
  const handlers = useRef({ onAddress, preview });
  handlers.current = { onAddress, preview };
  const [error, setError] = useState('');
  const [generation, setGeneration] = useState(0);
  const control = useRef(withControl);
  control.current = withControl;

  useEffect(() => {
    if (!open) return;
    const term = new Terminal({
      fontFamily: token('--font-mono'),
      fontSize: 13,
      cursorBlink: true,
      theme: {
        background: token('--color-canvas'),
        foreground: token('--color-text'),
        cursor: token('--color-accent'),
        selectionBackground: token('--color-surface-selected'),
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    fit.fit();
    const scan = portScanner((address) => handlers.current.onAddress(address));
    // Clicking a local address opens the preview, like VS Code's terminal links.
    const links = term.registerLinkProvider({
      provideLinks(line, done) {
        const text = term.buffer.active.getLine(line - 1)?.translateToString(true) ?? '';
        const found = [...text.matchAll(/https?:\/\/\S+/g)].flatMap((match) =>
          localAddresses(match[0]).map((address) => ({
            range: {
              start: { x: match.index + 1, y: line },
              end: { x: match.index + match[0].length, y: line },
            },
            text: match[0],
            activate: () => handlers.current.preview(address),
          })),
        );
        done(found.length ? found : undefined);
      },
    });
    let live = true;
    let terminalId = '';
    let sending = Promise.resolve();
    setError('');
    const fail = (caught: unknown) => {
      if (live) setError(errorMessage(caught));
      live = false;
    };
    (async () => {
      const opened = await control.current((id) =>
        command('openTerminal', { sessionId: id, cols: term.cols, rows: term.rows }),
      );
      terminalId = opened.result.terminalId;
      let cursor = 0;
      while (live) {
        const read = (
          await control.current((id) =>
            command('readTerminalOutput', { sessionId: id, terminalId, cursor, raw: true }),
          )
        ).result;
        if (!live) return;
        if (read.data) {
          const bytes = Uint8Array.from(atob(read.data), (char) => char.charCodeAt(0));
          term.write(bytes);
          scan(bytes);
        }
        cursor = read.cursor;
        if (!read.hasMore) await new Promise((resolve) => setTimeout(resolve, 150));
      }
    })().catch(fail);
    const typed = term.onData((input) => {
      if (!terminalId) return;
      sending = sending
        .then(() =>
          control.current((id) => command('writeTerminal', { sessionId: id, terminalId, input })),
        )
        .then(() => undefined, fail);
    });
    let resizeTimer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(() => {
      fit.fit();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (terminalId)
          void command('resizeTerminal', {
            sessionId,
            terminalId,
            cols: term.cols,
            rows: term.rows,
          }).catch(() => {});
      }, 200);
    });
    observer.observe(host.current!);
    return () => {
      live = false;
      clearTimeout(resizeTimer);
      observer.disconnect();
      typed.dispose();
      links.dispose();
      term.dispose();
    };
  }, [open, sessionId, generation]);

  return (
    <section className={`code-panel ${open ? 'is-open' : ''}`} aria-label="Terminal">
      <div className="code-panel-bar" role="tablist">
        <button
          className="code-panel-tab"
          role="tab"
          aria-selected={view === 'terminal'}
          onClick={() => {
            setView('terminal');
            setOpen(true);
          }}
        >
          Terminal
        </button>
        <button
          className="code-panel-tab"
          role="tab"
          aria-selected={view === 'ports'}
          onClick={() => {
            setView('ports');
            setOpen(true);
          }}
        >
          Ports{ports.length > 0 && <span className="code-panel-count">{ports.length}</span>}
        </button>
        <button
          className="code-panel-tab"
          role="tab"
          aria-selected={view === 'problems'}
          onClick={() => {
            setView('problems');
            setOpen(true);
          }}
        >
          Problems
          {problems.count > 0 && <span className="code-panel-count">{problems.count}</span>}
        </button>
        {output && (
          <button
            className="code-panel-tab"
            role="tab"
            aria-selected={view === 'output'}
            onClick={() => {
              setView('output');
              setOpen(true);
            }}
          >
            Output
          </button>
        )}
        <button
          className="code-panel-toggle"
          aria-label={open ? 'Hide panel' : 'Show panel'}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>
      </div>
      {open && error && view === 'terminal' && (
        <p className="code-panel-error" role="alert">
          {error}{' '}
          <button onClick={() => setGeneration((value) => value + 1)}>Start a new terminal</button>
        </p>
      )}
      {/* The shell keeps running while Ports is shown. */}
      {open && <div className="code-terminal" ref={host} hidden={view !== 'terminal'} />}
      {open && view === 'problems' && <div className="code-ports">{problems.content}</div>}
      {open && view === 'output' && output && <div className="code-ports">{output}</div>}
      {open && view === 'ports' && (
        <div className="code-ports">
          {ports.length === 0 ? (
            <p className="code-note">
              Start a server in the terminal, such as npm run dev, and its port appears here.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Port</th>
                  <th>Address</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ports.map((port) => (
                  <tr key={port}>
                    <td>{port}</td>
                    <td className="code-ports-address">localhost:{port}</td>
                    <td className="code-ports-actions">
                      <button
                        aria-label={`Preview port ${port}`}
                        title="Preview"
                        onClick={() => preview({ port, path: '/' })}
                      >
                        <Globe size={14} />
                      </button>
                      <button
                        aria-label={`Open port ${port} in a new tab`}
                        title="Open in new tab"
                        onClick={() => openInTab({ port, path: '/' })}
                      >
                        <ExternalLink size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
