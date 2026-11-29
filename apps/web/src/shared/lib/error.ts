// Browsers report a request that never reached the server as a TypeError with a
// vendor message: "Failed to fetch" (Chrome), "NetworkError when attempting to
// fetch resource." (Firefox) or "Load failed" (Safari).
const unreachable = /failed to fetch|networkerror|load failed/i;

/** The text to show for a caught error, with a plain message when Convoy can't be reached. */
export function errorMessage(
  error: unknown,
  fallback = 'Something went wrong. Try again.',
): string {
  if (error instanceof TypeError && unreachable.test(error.message))
    return 'Couldn’t reach Convoy. Check that it’s running, then try again.';
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
