/**
 * Songs a collection run has attempted so far. The API lists each one in the
 * same write as its streams. Returns null when the list cannot be read.
 */
export function getRunSongs(coverage: unknown) {
  if (!coverage || typeof coverage !== "object" || Array.isArray(coverage))
    return null;
  return Object.keys(coverage);
}
