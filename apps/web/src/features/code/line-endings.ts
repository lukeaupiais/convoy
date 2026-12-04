/** A file's line break, as VS Code shows it in the status bar. */
export type LineEnding = 'LF' | 'CRLF';

/**
 * A file as the editor holds it. CodeMirror keeps `\n` line breaks, so a file written with
 * `\r\n` is edited with `\n` and gets its own breaks back when saved, as in VS Code. A file
 * with both keeps the one most of its lines use.
 */
export function fromDisk(text: string): { text: string; eol: LineEnding } {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1 - crlf;
  return { text: text.replace(/\r\n?/g, '\n'), eol: crlf > lf ? 'CRLF' : 'LF' };
}

/** The editor's text with the file's own line breaks, for saving. */
export const toDisk = (text: string, eol: LineEnding = 'LF') =>
  eol === 'CRLF' ? text.replace(/\n/g, '\r\n') : text;
