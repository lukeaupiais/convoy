/** What a plugin's palette command printed, shown in the panel's Output tab. */
export type PluginRun = { title: string; running: boolean; text: string; isError?: boolean };

// "src/app.ts:41" or "./src/app.ts:41:3": a file in the folder and a line, as VS Code links them.
const LOCATION = /((?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)+\.\w+):(\d+)/g;

/** The text split into plain parts and file locations. */
export function outputParts(text: string) {
  const parts: ({ text: string } | { path: string; line: number; text: string })[] = [];
  let last = 0;
  for (const match of text.matchAll(LOCATION)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ path: match[1].replace(/^\.\//, ''), line: Number(match[2]), text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export function PluginOutput({
  run,
  openFile,
}: {
  run: PluginRun;
  openFile: (path: string, line: number) => void;
}) {
  return (
    <div className="code-plugin-output">
      <p className="code-note">
        {run.title}
        {run.running && ' …'}
      </p>
      {!run.running && (
        <pre className={run.isError ? 'is-error' : undefined}>
          {outputParts(run.text).map((part, index) =>
            'path' in part ? (
              <button
                key={index}
                className="code-link"
                onClick={() => openFile(part.path, part.line)}
              >
                {part.text}
              </button>
            ) : (
              part.text
            ),
          )}
        </pre>
      )}
    </div>
  );
}
