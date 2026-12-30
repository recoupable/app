import type { StreamHistory } from "./streamTypes";

/**
 * Watched songs to read again once this run has attempted all of them.
 * A day's total stays blank until every watched song has it, so reading
 * earlier would show nothing new.
 */
export function getArrivedStreamSongs(
  history: StreamHistory,
  coverage: unknown,
  watched: readonly string[],
) {
  if (!watched.length || !coverage || typeof coverage !== "object") return [];
  const attempts = new Map(Object.entries(coverage));
  const songs = new Set(watched);
  const recordings = history.recordings.filter(({ isrc }) => songs.has(isrc));
  if (!recordings.every(({ isrc }) => attempts.has(isrc))) return [];
  return recordings
    .filter(
      ({ isrc, latest_attempt }) =>
        latest_attempt !== undefined &&
        JSON.stringify(attempts.get(isrc)) !== JSON.stringify(latest_attempt),
    )
    .map(({ isrc }) => isrc);
}
