/**
 * Error trackers behind one interface, so a project's Production view works the
 * same whichever platform it uses. Each adapter validates its own settings and
 * returns errors in the shape the Errors view shows.
 */
export function createErrorSources(adapters) {
  function adapter(settings) {
    const value = Object.hasOwn(adapters, settings?.provider ?? '')
      ? adapters[settings.provider]
      : undefined;
    if (!value) throw new Error(`Error source ${settings?.provider ?? 'unknown'} is unavailable.`);
    return value;
  }
  const named = (settings, error) => ({ ...error, source: adapter(settings).name });
  return {
    providers: Object.keys(adapters),
    /** The stored settings for a provider: validated, normalized, without secrets. */
    validate(input) {
      return { ...adapter(input).validate(input), provider: input.provider };
    },
    assertReady(settings) {
      return adapter(settings).assertReady?.(settings);
    },
    probe(settings) {
      return adapter(settings).probe(settings);
    },
    async listIssues(settings, options) {
      return (await adapter(settings).listIssues(settings, options)).map((error) =>
        named(settings, error),
      );
    },
    async getIssue(settings, id) {
      return named(settings, await adapter(settings).getIssue(settings, id));
    },
  };
}
