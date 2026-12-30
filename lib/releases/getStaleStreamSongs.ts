import type { StreamHistory } from "./streamTypes";

/**
 * Loaded songs whose latest attempt differs from the one in this run's coverage.
 * The API sends null for a song not yet attempted. If it leaves the field out,
 * a refresh could never catch up, so those songs wait for the next full reload.
 */
export function getStaleStreamSongs(history: StreamHistory, coverage: unknown) {
  if (!coverage || typeof coverage !== "object") return [];
  const attempts = new Map(Object.entries(coverage));
  return history.recordings
    .filter(
      ({ isrc, latest_attempt }) =>
        latest_attempt !== undefined &&
        attempts.has(isrc) &&
        JSON.stringify(attempts.get(isrc)) !== JSON.stringify(latest_attempt),
    )
    .map(({ isrc }) => isrc);
}
