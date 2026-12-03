import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { command } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * VS Code's terminal panel: a real shell in the workspace, drawn by xterm.js. Output is read
 * from where the last read stopped, and every keystroke is sent as typed.
 */
export function TerminalPanel({
  sessionId,
  withControl,
}: {
  sessionId: string;
  /** Runs a command, taking control of the workspace back once if this tab lost it. */
  withControl: <T>(run: (sessionId: string) => Promise<T>) => Promise<T>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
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
        if (read.data) term.write(Uint8Array.from(atob(read.data), (char) => char.charCodeAt(0)));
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
      term.dispose();
    };
  }, [open, sessionId, generation]);

  return (
    <section className={`code-panel ${open ? 'is-open' : ''}`} aria-label="Terminal">
      <div className="code-panel-bar">
        <span className="code-panel-tab">Terminal</span>
        <button
          aria-label={open ? 'Hide terminal' : 'Show terminal'}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>
      </div>
      {open && error && (
        <p className="code-panel-error" role="alert">
          {error}{' '}
          <button onClick={() => setGeneration((value) => value + 1)}>Start a new terminal</button>
        </p>
      )}
      {open && <div className="code-terminal" ref={host} />}
    </section>
  );
}
