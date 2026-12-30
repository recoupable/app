import { getStaleStreamSongs } from "./getStaleStreamSongs";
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
  const songs = new Set(watched);
  const attempted = history.recordings.every(
    ({ isrc }) => !songs.has(isrc) || isrc in coverage,
  );
  if (!attempted) return [];
  return getStaleStreamSongs(history, coverage).filter((isrc) =>
    songs.has(isrc),
  );
}
