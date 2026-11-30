/** Reads a whole number typed by someone, or undefined when the text isn't one in range. */
export function parseWhole(text: string, min: number, max: number): number | undefined {
  if (!/^\s*-?\d+\s*$/.test(text)) return undefined;
  const value = Number(text);
  return value >= min && value <= max ? value : undefined;
}

/** Brings any typed text back into range, using min when it isn't a number. */
export function clampWhole(text: string, min: number, max: number): number {
  const value = Math.round(Number(text));
  return Number.isFinite(value) && text.trim() ? Math.max(min, Math.min(max, value)) : min;
}

/** A count with its noun, singular for one: "1 tool", "3 tools", "1,204 characters". */
export const countLabel = (n: number, noun: string, plural = `${noun}s`) =>
  `${n.toLocaleString()} ${n === 1 ? noun : plural}`;
