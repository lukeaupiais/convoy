import { Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { Download, Play } from 'lucide-react';
import { Suspense, useMemo, useRef, useState } from 'react';
import type { DataQueryResult } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { CodeEditor } from '../code';
import { DataGrid } from './DataGrid';
import { toCsv } from './csv';

/** A SQL tab: the editor Code uses, Run (⌘↵), and the results in a grid below it. */
export function QueryView({
  name,
  sql,
  edit,
  run,
  saved,
  save,
}: {
  name: string;
  sql: string;
  edit: (sql: string) => void;
  run: (sql: string) => Promise<DataQueryResult>;
  /** Saved queries save in place; a new one asks for its name first. */
  saved: boolean;
  save: (name: string) => Promise<void>;
}) {
  const [naming, setNaming] = useState<string>();
  const [result, setResult] = useState<DataQueryResult>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef({ sql, go: () => {} });
  latest.current.sql = sql;
  async function go() {
    if (running || !latest.current.sql.trim()) return;
    setRunning(true);
    setError('');
    try {
      setResult(await run(latest.current.sql));
    } catch (caught) {
      setResult(undefined);
      setError(errorMessage(caught));
    } finally {
      setRunning(false);
    }
  }
  latest.current.go = () => void go();
  async function store(as: string) {
    if (!as.trim()) return;
    setError('');
    try {
      await save(as.trim());
      setNaming(undefined);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  const saveNow = () =>
    saved ? void store(name) : setNaming(naming ?? name.replace(/\.sql$/, ''));
  const keys = useMemo(
    () => [
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              latest.current.go();
              return true;
            },
          },
        ]),
      ),
    ],
    [],
  );
  function download() {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([toCsv(result)], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name.replace(/\.sql$/, '')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
  const summary = !result
    ? ''
    : result.columns.length
      ? `${result.rows.length.toLocaleString()}${result.truncated ? '+' : ''} ${result.rows.length === 1 ? 'row' : 'rows'} · ${result.ms} ms`
      : `${result.command ?? 'Done'}${result.changed !== null ? ` · ${result.changed.toLocaleString()} rows changed` : ''} · ${result.ms} ms`;
  return (
    <div className="data-query">
      <div className="data-bar">
        <button className="primary" disabled={running || !sql.trim()} onClick={() => void go()}>
          <Play size={13} aria-hidden="true" />
          {running ? 'Running…' : 'Run'}
          <kbd>⌘↵</kbd>
        </button>
        {naming === undefined ? (
          <button className="secondary" disabled={!sql.trim()} onClick={saveNow}>
            Save
          </button>
        ) : (
          <form
            className="data-save"
            onSubmit={(event) => {
              event.preventDefault();
              void store(naming);
            }}
          >
            <input
              aria-label="Query name"
              value={naming}
              onChange={(event) => setNaming(event.target.value)}
              autoFocus
            />
            <span>.sql</span>
            <button type="submit" className="primary">
              Save
            </button>
            <button type="button" className="secondary" onClick={() => setNaming(undefined)}>
              Cancel
            </button>
          </form>
        )}
      </div>
      <div className="data-query-editor">
        <Suspense fallback={null}>
          <CodeEditor path={name} text={sql} onChange={edit} onSave={saveNow} extensions={keys} />
        </Suspense>
      </div>
      <div className="data-results-bar">
        <span>Results</span>
        <span className="data-bar-end">
          {summary}
          {result && result.columns.length > 0 && (
            <button className="secondary" onClick={download}>
              <Download size={13} aria-hidden="true" />
              Export CSV
            </button>
          )}
        </span>
      </div>
      {error && (
        <p className="data-error" role="alert">
          {error}
        </p>
      )}
      {result && result.columns.length > 0 && (
        <DataGrid columns={result.columns} rows={result.rows} />
      )}
      {result?.truncated && <p className="data-note">Showing the first 1,000 rows.</p>}
    </div>
  );
}
