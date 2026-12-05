/** Plain text helpers for the chat composer's @ menu; no imports, so tests load them directly. */

export type Token = { start: number; end: number; query: string; trigger: '@' | '/' };

/** The @word the caret is in, if any: @ at the start or after a space, then no spaces. */
export function mentionToken(text: string, caret: number): Token | undefined {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  if (!match) return undefined;
  return { start: caret - match[2].length - 1, end: caret, query: match[2], trigger: '@' };
}

/** A /skill-name typed at the very start of the message, with the caret still in it. */
export function skillToken(text: string, caret: number): Token | undefined {
  const match = /^\/([^\s/]*)$/.exec(text.slice(0, caret));
  return match ? { start: 0, end: caret, query: match[1], trigger: '/' } : undefined;
}

/** The mentions whose @text is still in the message, each once. */
export function keptMentions<M extends { kind: string; id: string; text: string }>(
  text: string,
  mentions: M[],
): Omit<M, 'text'>[] {
  const seen = new Set<string>();
  const present = (m: M) =>
    text.split(/\s+/).includes(m.text) && !seen.has(m.kind + m.id) && !!seen.add(m.kind + m.id);
  return mentions.filter(present).map(({ text: _text, ...mention }) => mention);
}
