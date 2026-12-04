import { ChevronDown, ChevronRight, CircleX, Info, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { Diagnostic, FileProblems } from './lsp/useLanguageServers';

const icons = {
  1: <CircleX size={14} className="code-problem-error" aria-label="Error" />,
  2: <TriangleAlert size={14} className="code-problem-warning" aria-label="Warning" />,
  3: <Info size={14} className="code-problem-info" aria-label="Note" />,
};

/** Error and warning counts across every file, as VS Code's status bar shows them. */
export function problemCounts(files: FileProblems[]) {
  const all = files.flatMap((file) => file.diagnostics);
  return {
    errors: all.filter((item) => (item.severity ?? 1) === 1).length,
    warnings: all.filter((item) => item.severity === 2).length,
  };
}

/** VS Code's Problems panel: what the language servers reported, by file, worst first. */
export function ProblemsView({
  files,
  reveal,
}: {
  files: FileProblems[];
  reveal: (file: FileProblems, diagnostic: Diagnostic) => void;
}) {
  const [folded, setFolded] = useState(new Set<string>());
  if (!files.length)
    return <p className="code-note">No problems have been detected in the open files.</p>;
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  return (
    <ul className="code-problems">
      {sorted.map((file) => {
        const open = !folded.has(file.path);
        const name = file.path.split('/').at(-1);
        const folder = file.path.split('/').slice(0, -1).join('/');
        const items = [...file.diagnostics].sort(
          (a, b) =>
            (a.severity ?? 1) - (b.severity ?? 1) ||
            a.range.start.line - b.range.start.line ||
            a.range.start.character - b.range.start.character,
        );
        return (
          <li key={file.path}>
            <button
              className="code-problems-file"
              aria-expanded={open}
              onClick={() =>
                setFolded((current) => {
                  const next = new Set(current);
                  if (!next.delete(file.path)) next.add(file.path);
                  return next;
                })
              }
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>{name}</span>
              {folder && <span className="code-problems-folder">{folder}</span>}
              <span className="code-panel-count">{items.length}</span>
            </button>
            {open && (
              <ul>
                {items.map((item, index) => (
                  <li key={index}>
                    <button className="code-problem" onClick={() => reveal(file, item)}>
                      {icons[(item.severity ?? 1) as 1 | 2 | 3] ?? icons[3]}
                      <span className="code-problem-message">{item.message}</span>
                      {item.source && (
                        <span className="code-problems-folder">
                          {item.source}
                          {item.code !== undefined && `(${item.code})`}
                        </span>
                      )}
                      <span className="code-problems-folder">
                        [Ln {item.range.start.line + 1}, Col {item.range.start.character + 1}]
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
