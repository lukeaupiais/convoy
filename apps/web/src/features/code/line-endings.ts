/** A file's line break, as VS Code shows it in the status bar. */
export type LineEnding = 'LF' | 'CRLF';

/**
 * A file as the editor holds it. CodeMirror keeps `\n` line breaks, so a file written with
 * `\r\n` is edited with `\n` and gets its own breaks back when saved, as in VS Code.
 */
export function fromDisk(text: string): { text: string; eol: LineEnding } {
  return { text: text.replace(/\r\n?/g, '\n'), eol: text.includes('\r\n') ? 'CRLF' : 'LF' };
}

/** The editor's text with the file's own line breaks, for saving. */
export const toDisk = (text: string, eol: LineEnding = 'LF') =>
  eol === 'CRLF' ? text.replace(/\n/g, '\r\n') : text;
