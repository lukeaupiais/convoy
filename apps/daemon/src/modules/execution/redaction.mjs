/** Shortest secret text that is masked; shorter values would mask ordinary output. */
const minimumLength = 4;

/**
 * Masks secret values as `***` in any string inside `value`, like CI logs do.
 * A multi-line secret is also masked line by line, since output can split it.
 */
export function redactSecrets(value, secrets) {
  const needles = [
    ...new Set(
      Object.values(secrets ?? {}).flatMap((secret) => [
        secret,
        ...secret.split(/\r?\n/).map((line) => line.trim()),
      ]),
    ),
  ]
    .filter((needle) => needle.length >= minimumLength)
    .sort((a, b) => b.length - a.length);
  if (!needles.length) return value;
  const mask = (text) => needles.reduce((masked, needle) => masked.replaceAll(needle, '***'), text);
  const walk = (item) => {
    if (typeof item === 'string') return mask(item);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object')
      return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry)]));
    return item;
  };
  return walk(value);
}
