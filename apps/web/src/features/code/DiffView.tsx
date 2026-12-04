import { ArrowDown, ArrowUp, FileText } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { MergeView, goToNextChunk, goToPreviousChunk } from '@codemirror/merge';
import { EditorState, StateEffect, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { convoyTheme, layout } from './editor-theme';

/**
 * VS Code's side-by-side diff of a changed file: HEAD on the left, the working tree on the
 * right, unchanged stretches folded away. It is read-only; Open File edits the file.
 */
export function DiffView({
  path,
  original,
  modified,
  colorTheme,
  openFile,
}: {
  path: string;
  original: string;
  modified: string;
  colorTheme?: Extension;
  openFile: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const merge = useRef<MergeView>(undefined);
  useEffect(() => {
    const side = (doc: string) => ({
      doc,
      extensions: [
        lineNumbers(),
        layout,
        colorTheme ?? convoyTheme,
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
      ],
    });
    const view = new MergeView({
      parent: host.current!,
      a: side(original),
      b: side(modified),
      collapseUnchanged: { margin: 3, minSize: 6 },
      gutter: true,
    });
    merge.current = view;
    let live = true;
    void LanguageDescription.matchFilename(languages, path)
      ?.load()
      .then((support) => {
        if (!live) return;
        for (const editor of [view.a, view.b])
          editor.dispatch({ effects: StateEffect.appendConfig.of(support) });
      })
      .catch(() => {});
    return () => {
      live = false;
      view.destroy();
    };
  }, [path, original, modified, colorTheme]);
  const step = (forward: boolean) => {
    const view = merge.current?.b;
    if (!view) return;
    (forward ? goToNextChunk : goToPreviousChunk)(view);
  };
  return (
    <div className="code-diff">
      <div className="code-diff-bar">
        <span>
          {path.split('/').at(-1)} <small>(Working Tree)</small>
        </span>
        <button aria-label="Previous change" title="Previous Change" onClick={() => step(false)}>
          <ArrowUp size={15} />
        </button>
        <button aria-label="Next change" title="Next Change" onClick={() => step(true)}>
          <ArrowDown size={15} />
        </button>
        <button aria-label="Open file" title="Open File" onClick={openFile}>
          <FileText size={15} />
        </button>
      </div>
      <div className="code-diff-panes" ref={host} />
    </div>
  );
}
