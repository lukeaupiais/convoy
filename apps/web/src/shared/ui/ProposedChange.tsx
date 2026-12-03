import { humanize } from '../lib/humanize';
import { lineDiff, patchPreview, readable } from '../lib/proposed-change';
import './proposed-change.css';

function Diff({ before, after }: { before: string; after: string }) {
  return (
    <pre className="tool-diff">
      {lineDiff(before, after).map((line, i) => (
        <span key={i} className={`diff-${line.kind}`}>
          {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '} {line.text}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

/**
 * What an agent's tool call would do, in the words a reviewer needs: a file write or patch as
 * its diff (or a new file's contents), anything else as its named arguments.
 */
export function ProposedChange({
  tool,
  args,
  before,
}: {
  tool: string;
  args: Record<string, unknown>;
  /** The file as the agent last read it, when the change is based on that read. */
  before?: string;
}) {
  if (tool === 'write_file' && typeof args.content === 'string')
    return (
      <>
        <p className="tool-file-path">{String(args.path ?? '')}</p>
        <p>
          {before !== undefined
            ? 'Proposed diff'
            : args.expectedHash === ''
              ? 'New file contents'
              : 'Proposed replacement contents'}
        </p>
        {before !== undefined ? (
          <Diff before={before} after={args.content} />
        ) : (
          <pre>{args.content}</pre>
        )}
        <small>
          {args.expectedHash === ''
            ? 'Creates a new file.'
            : 'Only writes if the file hasn’t changed since the agent read it.'}
        </small>
      </>
    );
  if (tool === 'apply_patch' && Array.isArray(args.edits)) {
    const patched = patchPreview(before, args.edits);
    return (
      <>
        <p className="tool-file-path">{String(args.path ?? '')}</p>
        <p>{patched === undefined ? 'Proposed exact edits' : 'Proposed diff'}</p>
        {patched === undefined ? (
          <pre>{readable(args.edits)}</pre>
        ) : (
          <Diff before={before ?? ''} after={patched} />
        )}
        <small>Applies only if the file hasn’t changed since the agent read it.</small>
      </>
    );
  }
  return (
    <dl className="tool-arguments">
      {Object.entries(args).map(([key, value]) => (
        <div key={key}>
          <dt>{humanize(key)}</dt>
          <dd>
            {key === 'command' || (typeof value === 'string' && value.includes('\n')) ? (
              <pre>{readable(value)}</pre>
            ) : (
              readable(value)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
